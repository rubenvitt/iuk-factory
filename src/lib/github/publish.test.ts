import { execFileSync } from "node:child_process";
import { generateKeyPairSync, randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { getDb, openTestDb, setDbForTests } from "@/lib/db";
import { jobs, requests, users } from "@/lib/db/schema";
import { claimNext, enqueue, finish, getJob, type JobRow } from "@/lib/jobs";
import { setSetting } from "@/lib/settings";
import { resetTokenCache } from "./app";
import { publishBundle, redact, secretIn, setRemoteUrlForTests, violations } from "./publish";

// isolated from the developer's git config (signing, hooks)
const env = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };
const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, env, encoding: "utf8" }).trim();
const pem = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({ type: "pkcs8", format: "pem" }).toString();

let tmp: string;
let remote: string;
let work: string;
let fetchMock: Mock<(url: string, init?: RequestInit) => Promise<Response>>;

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
  vi.restoreAllMocks();
  setDbForTests(undefined);
  setRemoteUrlForTests(undefined);
  vi.unstubAllGlobals();
  rmSync(tmp, { recursive: true, force: true });
  delete process.env.FACTORY_DATA_DIR;
  delete process.env.FACTORY_SECRET_KEY;
});

/** Commits `change` in the work clone and writes the agent bundle (HEAD minus main) for the job. */
function makeBundle(jobId: string, change: (dir: string) => void) {
  git(work, "checkout", "-qb", `agent-${jobId}`, "refs/heads/main");
  commit("agent", change);
  writeJobBundle(jobId);
}

function commit(message: string, change: (dir: string) => void) {
  change(work);
  git(work, "add", "-A");
  git(work, "commit", "-qm", message);
}

/** Bundle of HEAD (plus `extraRefs`) on top of main, as the worker uploads it. */
function writeJobBundle(jobId: string, ...extraRefs: string[]) {
  const file = join(process.env.FACTORY_DATA_DIR!, "bundles", `${jobId}.bundle`);
  mkdirSync(dirname(file), { recursive: true });
  git(work, "bundle", "create", "-q", file, "HEAD", ...extraRefs, "^refs/heads/main");
}

const mirror = () => join(process.env.FACTORY_DATA_DIR!, "repos", "o__suite.git");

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
  it("ignores case (fail-closed)", () => {
    const globs = ["**/*retention*", "Dockerfile"];
    expect(violations(["migrations/0070_Einsatz_RETENTION.sql", "DOCKERFILE", "src/ok.ts"], globs)).toEqual([
      "migrations/0070_Einsatz_RETENTION.sql",
      "DOCKERFILE",
    ]);
  });
});

describe("redact", () => {
  it("hides tokens in git urls", () => {
    expect(redact("fatal: https://x-access-token:ghs_abc@github.com/o/r.git")).toBe("fatal: https://x-access-token:***@github.com/o/r.git");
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

  it("a tag named main in the bundle cannot hide a protected change", async () => {
    const job = runningFeatureJob({ prTitle: "T", prBody: "B" });
    git(work, "checkout", "-qb", "agent", "refs/heads/main");
    commit("ci", (d) => writeFileSync(join(d, ".github/workflows/ci.yml"), "on: [push]\n"));
    git(work, "tag", "-a", "main", "-m", "falle");
    commit("feature", (d) => writeFileSync(join(d, "feature.ts"), "export {};\n"));
    writeJobBundle(job.id, "refs/tags/main");
    expect(await publishBundle(job)).toEqual({ rejected: [".github/workflows/ci.yml"] });
    expect(git(mirror(), "for-each-ref", "--format=%(refname)", "refs/tags")).toBe("");
    expect(remoteBranches()).toBe("");
  });

  it("main moving on after the agent's clone is not reverted", async () => {
    const job = runningFeatureJob({ prTitle: "T", prBody: "B" });
    const oldMain = git(work, "rev-parse", "refs/heads/main");
    makeBundle(job.id, (d) => writeFileSync(join(d, "feature.ts"), "export {};\n"));
    git(work, "checkout", "-q", "refs/heads/main");
    commit("neu auf main", (d) => writeFileSync(join(d, "README.md"), "neu\n"));
    git(work, "push", "-q", remote, "main");
    expect(await publishBundle(job)).toEqual({ prUrl: "https://github.com/o/suite/pull/7" });
    const tip = `refs/heads/factory/${job.id}`;
    expect(git(remote, "rev-parse", `${tip}^`)).toBe(oldMain);
    expect(git(remote, "diff", "--name-only", `${tip}^`, tip)).toBe("feature.ts");
  });

  it("publish pushes branch and opens PR", async () => {
    const job = runningFeatureJob({
      prTitle: "Filter für Erika",
      prBody: "Danke, Mustermann! Kontakt: erika@example.org bzw. ERIKA. Gilt auch in Amerika. Wunsch: geheimer Wunschtext",
    });
    git(work, "checkout", "-qb", "agent", "refs/heads/main");
    commit("Erika Mustermann wollte das", (d) => writeFileSync(join(d, "feature.ts"), "export {};\n"));
    commit("zweiter Schritt", (d) => writeFileSync(join(d, "feature.ts"), "export const x = 1;\n"));
    writeJobBundle(job.id);
    expect(await publishBundle(job)).toEqual({ prUrl: "https://github.com/o/suite/pull/7" });

    const branch = `factory/${job.id}`;
    expect(remoteBranches()).toBe(`refs/heads/${branch}`);
    expect(git(remote, "rev-parse", "main")).toBe(git(work, "rev-parse", "refs/heads/main"));
    // one squashed commit by the factory, none of the agent's commits or messages
    const range = `refs/heads/main..refs/heads/${branch}`;
    expect(git(remote, "log", "--format=%an|%ae|%cn|%ce", range)).toBe("IUK-Factory|factory@iuk-ue.de|IUK-Factory|factory@iuk-ue.de");
    const message = git(remote, "log", "--format=%B", range);
    expect(message).toBe(`Filter für [entfernt]\n\nErstellt von der IUK-Factory (Job ${job.id}).`);
    expect(git(remote, "show", `refs/heads/${branch}:feature.ts`)).toBe("export const x = 1;");

    const [, init] = fetchMock.mock.calls.find(([u]) => String(u).endsWith("/pulls"))!;
    const pr = JSON.parse(String(init?.body));
    expect(pr).toMatchObject({ head: branch, base: "main", draft: false });
    expect(pr.body).toContain(`\n\n---\nErstellt von der IUK-Factory (Job ${job.id}).`);
    for (const text of [pr.title, pr.body]) {
      expect(text).not.toMatch(/(?<!am)erika|mustermann|example\.org/i);
      expect(text).not.toContain("geheimer Wunschtext");
    }
    expect(pr.body).toContain("Amerika");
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

  it("publish failure refunds with a generic reason and keeps details on the job", async () => {
    const job = runningFeatureJob({ prTitle: "T", prBody: "B" });
    makeBundle(job.id, (d) => writeFileSync(join(d, "feature.ts"), "export {};\n"));
    const base = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) =>
      url.endsWith("/pulls") ? Response.json({ message: "kaputt" }, { status: 422 }) : base(url, init),
    );
    vi.spyOn(console, "error").mockImplementation(() => {});
    await finish(job.id, { status: "done" });
    expect(getJob(job.id)).toMatchObject({ outcome: "publish_failed", summary: "PR konnte nicht erstellt werden: GitHub 422: kaputt" });
    expect(getDb().select().from(requests).where(eq(requests.id, "r1")).get()).toMatchObject({
      status: "failed",
      refunded: 1,
      reason: "Veröffentlichung fehlgeschlagen.",
    });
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
    expect(JSON.parse(String(init?.body)).body).toMatch(/^Sieht gut aus\n\nDetails/);
  });

  it("token patterns are anchored: prose containing the prefixes is no secret", () => {
    expect(secretIn("highs_value laughs_ Dashs_x")).toBeNull();
    expect(secretIn(`token ghs_${"a1".repeat(18)}`)).not.toBeNull();
    expect(secretIn("github_pat_11ABCDEFGHIJKLMNOPQRSTUV_xyz")).not.toBeNull();
  });

  it("refuses to publish secrets in title, body or diff", async () => {
    setSetting("claude_oauth_token", "oauth-very-secret-123");
    const cases: [object, (d: string) => void][] = [
      [{ prTitle: "T", prBody: "Token: sk-ant-oat01-abcdefghijklmnopqrstuvwx" }, (d) => writeFileSync(join(d, "a.ts"), "export {};\n")],
      [{ prTitle: `ghp_${"abc123".repeat(6)}`, prBody: "B" }, (d) => writeFileSync(join(d, "b.ts"), "export {};\n")],
      [{ prTitle: "T", prBody: "B" }, (d) => writeFileSync(join(d, "c.ts"), "const t = 'oauth-very-secret-123';\n")],
      [{ prTitle: "T", prBody: "B" }, (d) => writeFileSync(join(d, "d.md"), "github_pat_11ABCDEFGHIJKLMNOPQRSTUV\n")],
    ];
    for (const [details, change] of cases) {
      const job = runningFeatureJob(details);
      makeBundle(job.id, change);
      git(work, "checkout", "-q", "refs/heads/main");
      await finish(job.id, { status: "done" });
      const done = getJob(job.id)!;
      expect(done.outcome).toBe("publish_failed");
      expect(done.summary).toMatch(/Geheimnis/);
      expect(done.summary).not.toMatch(/oauth-very-secret|abcdef|abc123|11ABC/);
    }
    expect(remoteBranches()).toBe("");
    expect(fetchMock.mock.calls.some(([u]) => String(u).endsWith("/pulls"))).toBe(false);
  });

  it("an unchanged line mentioning a token pattern does not block", async () => {
    git(work, "checkout", "-q", "main");
    commit("doku", (d) => writeFileSync(join(d, "TOKENS.md"), "Präfixe: ghs_ und ghp_\n"));
    git(work, "push", "-q", remote, "main");
    const job = runningFeatureJob({ prTitle: "T", prBody: "B" });
    makeBundle(job.id, (d) => writeFileSync(join(d, "TOKENS.md"), "Präfixe: ghs_ und ghp_\nweitere Zeile\n"));
    expect(await publishBundle(job)).toEqual({ prUrl: "https://github.com/o/suite/pull/7" });
  });
});
