import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Job } from "./api.ts";
import { runDevJob } from "./dev.ts";
import { fakeSession as fakeSessionWith } from "./fixtures/fake-session.ts";

const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();

let root: string;
let workDir: string;
beforeEach(() => {
  process.env.FACTORY_CLAUDE_BIN = join(import.meta.dirname, "fixtures", "fake-claude.sh");
  // the developer's global git config (commit signing) must not leak into the test repos
  process.env.GIT_CONFIG_GLOBAL = "/dev/null";
  root = mkdtempSync(join(tmpdir(), "dev-test-"));
  // origin: <root>/github/acme/suite.git with one commit on main
  const seed = join(root, "seed");
  mkdirSync(seed);
  git(seed, "init", "-q", "-b", "main");
  writeFileSync(join(seed, "README.md"), "hallo\n");
  git(seed, "add", ".");
  git(seed, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "init");
  mkdirSync(join(root, "github", "acme"), { recursive: true });
  git(root, "clone", "-q", "--bare", seed, join(root, "github", "acme", "suite.git"));
  workDir = join(root, "work");
  mkdirSync(workDir);
  writeFileSync(join(workDir, ".stale"), "von vorher");
});
afterEach(() => {
  delete process.env.FACTORY_CLAUDE_BIN;
  delete process.env.GIT_CONFIG_GLOBAL;
});

const job = (prompt: string): Job => ({
  id: "job1",
  kind: "feature",
  payload: {},
  prompt,
  claude: { oauthToken: "t", maxTurns: 5, timeoutMin: 1, settings: {} },
  repo: "acme/suite",
});
const fakeSession = () => fakeSessionWith({ GIT_CONFIG_GLOBAL: "/dev/null" });
const runDev = (j: Job, s: ReturnType<typeof fakeSession>["session"]) =>
  runDevJob(j, s, { workDir, gitBase: `file://${join(root, "github")}` });

describe("dev role", () => {
  it("dev uploads bundle only when commits exist", async () => {
    const none = fakeSession();
    await runDev(job("fixture=ok.jsonl"), none.session);
    expect(none.calls.finish).toEqual([{ status: "done", costUsd: 0.1234 }]);
    expect(none.calls.bundles).toHaveLength(0);
    expect(existsSync(join(workDir, ".stale"))).toBe(false);

    const some = fakeSession();
    await runDev(job("fixture=ok.jsonl commit=1"), some.session);
    expect(some.calls.finish).toEqual([{ status: "done", costUsd: 0.1234 }]);
    expect(some.calls.bundles).toHaveLength(1);
    // the bundle carries HEAD on top of main, committed by the factory identity on branch factory/<jobId>
    const repo = join(workDir, "repo");
    expect(git(repo, "branch", "--show-current")).toBe("factory/job1");
    expect(git(repo, "log", "-1", "--format=%an <%ae>")).toBe("IUK-Factory <factory@iuk-ue.de>");
    expect(git(repo, "bundle", "list-heads", join(workDir, "out.bundle"))).toMatch(/ HEAD$/);
  });

  it("rate limit pauses dev job", async () => {
    const { session, calls } = fakeSession();
    await runDev(job("fixture=rate-limit-retry.jsonl commit=1"), session);
    expect(calls.finish).toHaveLength(1);
    expect(calls.finish[0]).toMatchObject({ status: "paused" });
    expect(calls.finish[0].resumeAt).toBeGreaterThan(Date.now());
    expect(calls.bundles).toHaveLength(0);
  });

  it("fails without running claude when the clone fails", async () => {
    const { session, calls } = fakeSession();
    await runDev({ ...job("fixture=ok.jsonl"), repo: "acme/missing" }, session);
    expect(calls.finish).toEqual([{ status: "failed", error: expect.stringContaining("Vorbereitung fehlgeschlagen") }]);
    expect(calls.lines).toHaveLength(0);
  });
});
