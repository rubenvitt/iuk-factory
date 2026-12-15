import { execFileSync } from "node:child_process";
import { generateKeyPairSync, randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDb, openTestDb, setDbForTests } from "@/lib/db";
import { jobs, requests, users } from "@/lib/db/schema";
import { claimNext, enqueue, finish, getJob, type JobRow } from "@/lib/jobs";
import { setSetting } from "@/lib/settings";
import { resetTokenCache } from "./app";
import { branchSlug, publishBundle, redact, setRemoteUrlForTests, violations } from "./publish";

// isolated from the developer's git config (signing, hooks)
const env = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };
const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, env, encoding: "utf8" }).trim();
const pem = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({ type: "pkcs8", format: "pem" }).toString();

let tmp: string;
let remote: string;
let work: string;
let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), "factory-publish-"));
  process.env.FACTORY_DATA_DIR = join(tmp, "data");
  process.env.FACTORY_SECRET_KEY = randomBytes(32).toString("base64");
  setDbForTests(openTestDb());
  resetTokenCache();
  setSetting("github_app_id", "1");
  setSetting("github_app_private_key", pem);
  setSetting("github_installation_id", "9");
  setSetting("suite_repo", "o/suite");

  remote = join(tmp, "remote.git");
  work = join(tmp, "work");
  git(tmp, "init", "-q", "--bare", "-b", "main", remote);
  git(tmp, "init", "-q", "-b", "main", work);
  writeFileSync(join(work, "README.md"), "hallo\n");
  mkdirSync(join(work, ".github/workflows"), { recursive: true });
  writeFileSync(join(work, ".github/workflows/ci.yml"), "on: push\n");
  git(work, "add", ".");
  git(work, "commit", "-qm", "init");
  git(work, "push", "-q", remote, "main");
  setRemoteUrlForTests(() => remote);

  fetchMock = vi.fn(async (url: string) => {
    if (url.endsWith("/access_tokens"))
      return Response.json({ token: "ghs_secret", expires_at: new Date(Date.now() + 3_600_000).toISOString() }, { status: 201 });
    if (url === "https://api.github.com/repos/o/suite/pulls")
      return Response.json({ html_url: "https://github.com/o/suite/pull/7", number: 7 }, { status: 201 });
    return new Response("unerwartet", { status: 500 });
  });
  vi.stubGlobal("fetch", fetchMock);

  getDb().insert(users).values({ id: "u1", email: "erika@example.org", name: "Erika Mustermann" }).run();
  getDb()
    .insert(requests)
    .values({ id: "r1", userId: "u1", title: "Filter für Geräteliste", description: "geheimer Wunschtext", createdAt: 0, weekKey: "2026-W51" })
    .run();
});

afterEach(() => {
  setDbForTests(undefined);
  setRemoteUrlForTests(undefined);
  vi.unstubAllGlobals();
  rmSync(tmp, { recursive: true, force: true });
  delete process.env.FACTORY_DATA_DIR;
  delete process.env.FACTORY_SECRET_KEY;
});

/** Commits `change` in the work clone and writes the agent bundle (HEAD minus main) for the job. */
function makeBundle(jobId: string, change: (dir: string) => void) {
  git(work, "checkout", "-qb", `agent-${jobId}`, "main");
  change(work);
  git(work, "add", "-A");
  git(work, "commit", "-qm", "agent");
  const file = join(process.env.FACTORY_DATA_DIR!, "bundles", `${jobId}.bundle`);
  mkdirSync(dirname(file), { recursive: true });
  git(work, "bundle", "create", "-q", file, "HEAD", "^main");
}

function runningFeatureJob(details: object): JobRow {
  const job = enqueue("feature", { requestId: "r1" }, { requestId: "r1" });
  claimNext("dev");
  getDb()
    .update(jobs)
    .set({ outcome: "pr", summary: "Filter gebaut", result: JSON.stringify({ details }) })
    .where(eq(jobs.id, job.id))
    .run();
  return getJob(job.id)!;
}

const remoteBranches = () => git(remote, "for-each-ref", "--format=%(refname)", "refs/heads/factory");

describe("violations", () => {
  it("matches protected globs, also inside dot directories", () => {
    const globs = [".github/**", "**/.env*", "**/*retention*", "compose.yaml", "{.npmrc,.yarnrc}"];
    expect(violations(["src/a.ts", ".github/workflows/ci.yml", ".devcontainer/.env", ".x/a_retention.ts", "sub/compose.yaml", ".npmrc"], globs)).toEqual([
      ".github/workflows/ci.yml",
      ".devcontainer/.env",
      ".x/a_retention.ts",
      ".npmrc",
    ]);
  });
});

describe("redact", () => {
  it("hides tokens in git urls", () => {
    expect(redact("fatal: https://x-access-token:ghs_abc@github.com/o/r.git")).toBe("fatal: https://x-access-token:***@github.com/o/r.git");
  });
});

describe("branchSlug", () => {
  it("is lowercase ascii from the request title, max 40", () => {
    const job = runningFeatureJob({});
    expect(branchSlug(job)).toBe("filter-fur-gerateliste");
    getDb().update(requests).set({ title: "Ä".repeat(10) + " " + "x".repeat(60) }).run();
    expect(branchSlug(job)).toBe("aaaaaaaaaa-" + "x".repeat(29));
  });
});

describe("publishBundle", () => {
  it("rejects bundle touching protected path", async () => {
    const job = runningFeatureJob({ prTitle: "T", prBody: "B" });
    makeBundle(job.id, (d) => writeFileSync(join(d, ".github/workflows/ci.yml"), "on: [push, pull_request]\n"));
    expect(await publishBundle(job)).toEqual({ rejected: [".github/workflows/ci.yml"] });
    expect(remoteBranches()).toBe("");
    expect(fetchMock.mock.calls.some(([u]) => String(u).endsWith("/pulls"))).toBe(false);
  });

  it("rejects a rename out of a protected path", async () => {
    const job = runningFeatureJob({ prTitle: "T", prBody: "B" });
    makeBundle(job.id, (d) => git(d, "mv", ".github/workflows/ci.yml", "ci.yml"));
    expect(await publishBundle(job)).toEqual({ rejected: [".github/workflows/ci.yml"] });
    expect(remoteBranches()).toBe("");
  });

  it("publish pushes branch and opens PR", async () => {
    const job = runningFeatureJob({ prTitle: "Filter für Erika Mustermann", prBody: "Fragen an erika@example.org. Wunsch: geheimer Wunschtext" });
    makeBundle(job.id, (d) => writeFileSync(join(d, "feature.ts"), "export {};\n"));
    expect(await publishBundle(job)).toEqual({ prUrl: "https://github.com/o/suite/pull/7" });

    const branch = `factory/${job.id}-filter-fur-gerateliste`;
    expect(remoteBranches()).toBe(`refs/heads/${branch}`);
    expect(git(remote, "rev-parse", "main")).toBe(git(work, "rev-parse", "main"));

    const [, init] = fetchMock.mock.calls.find(([u]) => String(u).endsWith("/pulls"))!;
    const pr = JSON.parse(init.body);
    expect(pr).toMatchObject({ head: branch, base: "main", draft: false });
    expect(pr.body).toContain(`\n\n---\nErstellt von der IUK-Factory (Job ${job.id}).`);
    for (const text of [pr.title, pr.body]) {
      expect(text).not.toMatch(/erika|mustermann/i);
      expect(text).not.toContain("geheimer Wunschtext");
    }
  });
});

describe("finish hooks", () => {
  it("feature job with bundle ends with an open PR on the request", async () => {
    const job = runningFeatureJob({ prTitle: "Filter", prBody: "Body" });
    makeBundle(job.id, (d) => writeFileSync(join(d, "feature.ts"), "export {};\n"));
    await finish(job.id, { status: "done" });
    const saved = getJob(job.id)!;
    expect(saved.outcome).toBe("pr_opened");
    expect(JSON.parse(saved.result!)).toMatchObject({ prUrl: "https://github.com/o/suite/pull/7", details: { prTitle: "Filter" } });
    expect(getDb().select().from(requests).where(eq(requests.id, "r1")).get()).toMatchObject({
      status: "pr_open",
      prUrl: "https://github.com/o/suite/pull/7",
    });
  });

  it("feature job with protected change is rejected and refunded", async () => {
    const job = runningFeatureJob({ prTitle: "T", prBody: "B" });
    makeBundle(job.id, (d) => writeFileSync(join(d, ".env"), "X=1\n"));
    await finish(job.id, { status: "done" });
    expect(getJob(job.id)).toMatchObject({ outcome: "rejected_paths" });
    expect(JSON.parse(getJob(job.id)!.result!).rejected).toEqual([".env"]);
    expect(getDb().select().from(requests).where(eq(requests.id, "r1")).get()).toMatchObject({ status: "failed", refunded: 1 });
  });

  it("bundle without changes becomes infeasible", async () => {
    const job = runningFeatureJob({ prTitle: "T", prBody: "B" });
    const file = join(process.env.FACTORY_DATA_DIR!, "bundles", `${job.id}.bundle`);
    mkdirSync(dirname(file), { recursive: true });
    git(work, "bundle", "create", "-q", file, "HEAD");
    await finish(job.id, { status: "done" });
    expect(getJob(job.id)).toMatchObject({ outcome: "infeasible", summary: "Keine Änderungen" });
    expect(remoteBranches()).toBe("");
  });

  it("outcome pr without bundle becomes infeasible", async () => {
    const job = runningFeatureJob({ prTitle: "T", prBody: "B" });
    await finish(job.id, { status: "done" });
    expect(getJob(job.id)).toMatchObject({ outcome: "infeasible", summary: "Keine Änderungen" });
    expect(getDb().select().from(requests).where(eq(requests.id, "r1")).get()).toMatchObject({ status: "unclear", refunded: 1 });
  });

  it("update_review comments on the PR", async () => {
    fetchMock.mockImplementation(async (url: string) =>
      url.endsWith("/access_tokens")
        ? Response.json({ token: "ghs_secret", expires_at: new Date(Date.now() + 3_600_000).toISOString() }, { status: 201 })
        : Response.json({ id: 1 }, { status: 201 }),
    );
    const job = enqueue("update_review", { repo: "o/suite", number: 12, title: "Bump x", url: "u", headSha: "abc" });
    claimNext("dev");
    getDb().update(jobs).set({ outcome: "review", summary: "Sieht gut aus", result: JSON.stringify({ details: { body: "Details" } }) }).where(eq(jobs.id, job.id)).run();
    await finish(job.id, { status: "done" });
    const [url, init] = fetchMock.mock.calls.find(([u]) => String(u).includes("/comments"))!;
    expect(url).toBe("https://api.github.com/repos/o/suite/issues/12/comments");
    expect(JSON.parse(init.body).body).toMatch(/^Sieht gut aus\n\nDetails/);
  });
});
