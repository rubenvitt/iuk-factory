import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Job } from "./api.ts";
import { pnpmInstallArgs, runDevJob } from "./dev.ts";
import { fakeSession as fakeSessionWith } from "./fixtures/fake-session.ts";

const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();

let root: string;
let workDir: string;
let gitConfig: string;
beforeEach(() => {
  process.env.FACTORY_CLAUDE_BIN = join(import.meta.dirname, "fixtures", "fake-claude.sh");
  root = mkdtempSync(join(tmpdir(), "dev-test-"));
  // GitHub stand-in: real https URLs (with and without token) are rewritten to local bare repos;
  // the file also keeps the developer's global git config (commit signing) out of the test repos
  gitConfig = join(root, "gitconfig");
  const github = `file://${join(root, "github")}/`;
  writeFileSync(
    gitConfig,
    `[url "${github}"]\n\tinsteadOf = https://github.com/\n\tinsteadOf = https://x-access-token:tok123@github.com/\n`,
  );
  process.env.GIT_CONFIG_GLOBAL = gitConfig;
  // origin: <root>/github/acme/suite.git with one commit on main and a PR head at refs/pull/7/head
  const seed = join(root, "seed");
  mkdirSync(seed);
  git(seed, "init", "-q", "-b", "main");
  writeFileSync(join(seed, "README.md"), "hallo\n");
  git(seed, "add", ".");
  git(seed, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "init");
  git(seed, "switch", "-q", "-c", "bump");
  writeFileSync(join(seed, "README.md"), "hallo 2\n");
  git(seed, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qam", "Bump");
  mkdirSync(join(root, "github", "acme"), { recursive: true });
  const bare = join(root, "github", "acme", "suite.git");
  git(root, "clone", "-q", "--bare", seed, bare);
  git(bare, "update-ref", "refs/pull/7/head", "refs/heads/bump");
  workDir = join(root, "work");
  mkdirSync(workDir);
  writeFileSync(join(workDir, ".stale"), "von vorher");
  mkdirSync(join(workDir, ".pnpm-store"));
  writeFileSync(join(workDir, ".pnpm-store", "keep"), "cache");
});
afterEach(() => {
  delete process.env.FACTORY_CLAUDE_BIN;
  delete process.env.GIT_CONFIG_GLOBAL;
});

const job = (prompt: string, extra: Partial<Job> = {}): Job => ({
  id: "job1",
  kind: "feature",
  payload: {},
  prompt,
  claude: { oauthToken: "t", maxTurns: 5, timeoutMin: 1, settings: {} },
  repo: "acme/suite",
  ...extra,
});
const fakeSession = () => fakeSessionWith({ GIT_CONFIG_GLOBAL: gitConfig });
const runDev = (j: Job, s: ReturnType<typeof fakeSession>["session"]) => runDevJob(j, s, { workDir });

describe("pnpm store", () => {
  it("installs into the store on the work volume", () => {
    expect(pnpmInstallArgs(workDir)).toEqual(["install", "--frozen-lockfile", "--store-dir", join(workDir, ".pnpm-store")]);
  });
});

describe("dev role", () => {
  it("dev uploads bundle only when commits exist", async () => {
    const none = fakeSession();
    await runDev(job("fixture=ok.jsonl"), none.session);
    expect(none.calls.finish).toEqual([{ status: "done", costUsd: 0.1234 }]);
    expect(none.calls.bundles).toHaveLength(0);
    expect(existsSync(join(workDir, ".stale"))).toBe(false);
    expect(existsSync(join(workDir, ".pnpm-store", "keep"))).toBe(true);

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

  it("points the agent's pnpm at the store on the work volume", async () => {
    const dump = join(root, "env.txt");
    await runDev(job(`fixture=ok.jsonl envdump=${dump}`), fakeSession().session);
    expect(readFileSync(dump, "utf8")).toContain(`pnpm_config_store_dir=${join(workDir, ".pnpm-store")}`);
  });

  it("rate limit pauses dev job", async () => {
    const { session, calls } = fakeSession();
    await runDev(job("fixture=rate-limit-retry.jsonl commit=1"), session);
    expect(calls.finish).toHaveLength(1);
    expect(calls.finish[0]).toMatchObject({ status: "paused" });
    expect(calls.finish[0].resumeAt).toBeGreaterThan(Date.now());
    expect(calls.bundles).toHaveLength(0);
  });

  it("leaves no clone token in the repo and fetches the PR head for a review", async () => {
    const { session, calls } = fakeSession();
    await runDev(job("fixture=ok.jsonl", { kind: "update_review", payload: { number: 7 }, cloneToken: "tok123" }), session);
    expect(calls.finish).toEqual([{ status: "done", costUsd: 0.1234 }]);
    const repo = join(workDir, "repo");
    expect(readFileSync(join(repo, ".git", "config"), "utf8")).not.toContain("tok123");
    expect(git(repo, "config", "--get", "remote.origin.url")).toBe("https://github.com/acme/suite.git");
    expect(git(repo, "log", "-1", "--format=%s", "pr")).toBe("Bump");
  });

  it("runs git lfs pull while the clone token is still configured", async () => {
    const bin = join(root, "bin");
    mkdirSync(bin);
    const log = join(root, "lfs.log");
    writeFileSync(join(bin, "git-lfs"), `#!/bin/sh\ngit config --get remote.origin.url >> "${log}"\n`);
    chmodSync(join(bin, "git-lfs"), 0o755);
    const path = process.env.PATH;
    process.env.PATH = `${bin}:${path}`;
    try {
      await runDev(job("fixture=ok.jsonl", { cloneToken: "tok123" }), fakeSession().session);
    } finally {
      process.env.PATH = path;
    }
    expect(readFileSync(log, "utf8")).toContain("tok123");
  });

  it("fails without running claude when the clone fails", async () => {
    const { session, calls } = fakeSession();
    await runDev(job("fixture=ok.jsonl", { repo: "acme/missing" }), session);
    expect(calls.finish).toEqual([{ status: "failed", error: expect.stringContaining("Vorbereitung fehlgeschlagen") }]);
    expect(calls.lines).toHaveLength(0);
  });
});
