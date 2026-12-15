import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { workerToken, type Job } from "./api.ts";
import { detectRateLimit, nextBerlinTime, runClaude } from "./claude.ts";
import { fakeSession } from "./fixtures/fake-session.ts";
import { runOpsJob } from "./ops.ts";

const fixtures = join(import.meta.dirname, "fixtures");
const fixtureLines = (name: string) =>
  readFileSync(join(fixtures, name), "utf8").trim().split("\n").map((l) => JSON.parse(l) as object);

let dir: string;
beforeEach(() => {
  process.env.FACTORY_CLAUDE_BIN = join(fixtures, "fake-claude.sh");
  dir = mkdtempSync(join(tmpdir(), "claude-test-"));
});
afterEach(() => {
  for (const k of ["FACTORY_CLAUDE_BIN", "ANTHROPIC_API_KEY", "FACTORY_SECRET_KEY"]) delete process.env[k];
});

const base = { oauthToken: "oauth-tok", maxTurns: 7, timeoutMin: 1, settings: { permissions: { allow: ["Grep"] } } };
const run = (prompt: string, extra: Partial<Parameters<typeof runClaude>[0]> = {}) => {
  const lines: string[] = [];
  return runClaude({ ...base, prompt, cwd: dir, onLine: (l) => lines.push(l), ...extra }).then((r) => ({ r, lines }));
};

describe("runClaude", () => {
  it("parses cost from result event", async () => {
    const { r, lines } = await run("fixture=ok.jsonl");
    expect(r).toEqual({ kind: "ok", costUsd: 0.1234 });
    expect(lines).toHaveLength(3);
  });

  it("passes the agreed flags", async () => {
    const args = join(dir, "args");
    await run(`fixture=ok.jsonl args=${args}`, { allowedTools: ["Grep", "Bash(iuk-act *)"] });
    const argv = readFileSync(args, "utf8").trim().split("\n");
    expect(argv.slice(0, 1)).toEqual(["-p"]);
    const flag = (f: string) => argv[argv.indexOf(f) + 1];
    expect(flag("--output-format")).toBe("stream-json");
    expect(argv).toContain("--verbose");
    expect(flag("--max-turns")).toBe("7");
    expect(flag("--permission-mode")).toBe("dontAsk");
    expect(flag("--allowedTools")).toBe("Grep,Bash(iuk-act *)");
  });

  it("api key is removed from child env", async () => {
    process.env.ANTHROPIC_API_KEY = "sk-ant-secret";
    process.env.FACTORY_SECRET_KEY = "very-secret";
    const dump = join(dir, "env");
    await run(`fixture=ok.jsonl envdump=${dump}`, {
      env: { FACTORY_JOB_ID: "j1", FACTORY_JOB_TOKEN: "job-tok", FACTORY_WORKER_TOKEN: "role-tok", SNEAKY: "x" },
    });
    const env = readFileSync(dump, "utf8");
    expect(env).not.toContain("ANTHROPIC_API_KEY");
    expect(env).not.toContain("very-secret");
    expect(env).not.toContain("SNEAKY");
    expect(env).toContain("CLAUDE_CODE_OAUTH_TOKEN=oauth-tok");
    expect(env).toContain("FACTORY_JOB_ID=j1");
    expect(env).toContain("FACTORY_JOB_TOKEN=job-tok");
    expect(env).not.toContain("FACTORY_WORKER_TOKEN");
    expect(env).not.toContain("role-tok");
  });

  it("timeout kills child", async () => {
    const t0 = Date.now();
    const { r } = await run("sleep=30", { timeoutMin: 0.005 });
    expect(r.kind).toBe("timeout");
    expect(Date.now() - t0).toBeLessThan(5_000);
  });

  it("reports a failing run as error", async () => {
    const { r } = await run("exit=3");
    expect(r).toMatchObject({ kind: "error", message: expect.stringContaining("3") });
  });

  it("kills leftover grandchildren when claude exits", async () => {
    const pidFile = join(dir, "bg.pid");
    const { r } = await run(`fixture=ok.jsonl bg=${pidFile}`);
    expect(r.kind).toBe("ok");
    const pid = Number(readFileSync(pidFile, "utf8"));
    // SIGKILL lands asynchronously, and an unreaped zombie still answers kill(pid, 0): poll, zombie counts as gone
    const gone = () => {
      try {
        process.kill(pid, 0);
      } catch {
        return true;
      }
      try {
        return readFileSync(`/proc/${pid}/stat`, "utf8").split(") ")[1]?.startsWith("Z") ?? false;
      } catch {
        return false;
      }
    };
    const until = Date.now() + 3_000;
    while (!gone() && Date.now() < until) await new Promise((r) => setTimeout(r, 50));
    expect(gone()).toBe(true);
  });

  it("stops at the first rate limit event", async () => {
    const t0 = Date.now();
    const { r } = await run("fixture=rate-limit-retry.jsonl sleep=30");
    expect(r.kind).toBe("rate_limited");
    expect(r.resetAt).toBeGreaterThan(Date.now());
    expect(Date.now() - t0).toBeLessThan(5_000);
  });
});

describe("detectRateLimit", () => {
  const now = Date.parse("2026-12-15T13:00:00Z"); // 14:00 in Berlin

  it("matches api_retry with rate_limit from the third attempt, unknown reset → now + 1 h", () => {
    const [, first, second, third] = fixtureLines("rate-limit-retry.jsonl");
    expect(detectRateLimit(first, now)).toBeNull();
    expect(detectRateLimit(second, now)).toBeNull();
    expect(detectRateLimit(third, now)).toEqual({ resetAt: now + 3_600_000 });
    expect(detectRateLimit({ type: "system", subtype: "api_retry", attempt: 3, error_status: 429 }, now)).toEqual({ resetAt: now + 3_600_000 });
  });

  it("ignores limit wording outside the result text and other limits", () => {
    for (const line of fixtureLines("false-positives.jsonl")) expect(detectRateLimit(line, now)).toBeNull();
  });

  it("matches a limit result and parses the reset time in Europe/Berlin", () => {
    const result = fixtureLines("rate-limit-result.jsonl").at(-1)!;
    expect(detectRateLimit(result, now)).toEqual({ resetAt: Date.parse("2026-12-15T14:45:00Z") });
    expect(detectRateLimit(fixtureLines("ok.jsonl").at(-1)!, now)).toBeNull();
    // api_error as seen on real error results (there: "no_credential")
    expect(detectRateLimit({ type: "result", is_error: true, api_error: "rate_limit", result: "" }, now)).toEqual({ resetAt: now + 3_600_000 });
    expect(detectRateLimit({ type: "result", is_error: true, api_error: "no_credential", result: "Not logged in" }, now)).toBeNull();
    // a successful result that merely quotes the limit text or carries api_error is no limit
    expect(detectRateLimit({ type: "result", is_error: false, result: "You have reached your configured limit" }, now)).toBeNull();
    expect(detectRateLimit({ type: "result", is_error: false, api_error: "rate_limit", result: "" }, now)).toBeNull();
  });

  it("reset times roll to the next day and honour DST", () => {
    expect(nextBerlinTime("1pm", now)).toBe(Date.parse("2026-12-16T12:00:00Z"));
    expect(nextBerlinTime("15:30", now)).toBe(Date.parse("2026-12-15T14:30:00Z"));
    // 25.10.2026: 00:30 CEST, at 15:00 it is CET again
    expect(nextBerlinTime("3pm", Date.parse("2026-10-24T22:30:00Z"))).toBe(Date.parse("2026-10-25T14:00:00Z"));
    expect(nextBerlinTime("soon", now)).toBeNull();
  });
});

describe("ops role", () => {
  const job = (prompt: string): Job => ({
    id: "ops1",
    kind: "ops",
    payload: {},
    prompt,
    claude: { ...base, settings: { permissions: { allow: ["Grep"] } } },
  });

  it("rate limit escalates ops job", async () => {
    const { session, calls } = fakeSession();
    await runOpsJob(job("fixture=rate-limit-result.jsonl"), session);
    expect(calls.finish).toEqual([{ status: "failed", costUsd: 0, error: "rate_limit" }]);
    expect(calls.lines.length).toBeGreaterThan(0);
  });

  it("finishes done when claude succeeds", async () => {
    const { session, calls } = fakeSession();
    await runOpsJob(job("fixture=ok.jsonl"), session);
    expect(calls.finish).toEqual([{ status: "done", costUsd: 0.1234 }]);
  });
});

describe("workerToken", () => {
  it("prefers FACTORY_WORKER_TOKEN and falls back to the role token", () => {
    expect(workerToken("ops", { FACTORY_WORKER_TOKEN: "a", FACTORY_WORKER_TOKEN_OPS: "b" })).toBe("a");
    expect(workerToken("ops", { FACTORY_WORKER_TOKEN_OPS: "b", FACTORY_WORKER_TOKEN_DEV: "c" })).toBe("b");
    expect(workerToken("dev", { FACTORY_WORKER_TOKEN_OPS: "b", FACTORY_WORKER_TOKEN_DEV: "c" })).toBe("c");
    expect(workerToken("dev", {})).toBeUndefined();
  });
});
