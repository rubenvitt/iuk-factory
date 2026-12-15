import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { getDb, openTestDb, setDbForTests } from "@/lib/db";
import { jobs } from "@/lib/db/schema";
import { claimNext, enqueue, getJob, resetHooksForTests } from "@/lib/jobs";
import { setSetting } from "@/lib/settings";
import { POST as bundle } from "./jobs/[id]/bundle/route";
import { POST as report } from "./jobs/[id]/report/route";
import { GET as next } from "./next/route";
import { POST as transcript } from "./jobs/[id]/transcript/route";
import { POST as finishRoute } from "./jobs/[id]/finish/route";

const auth = (t: string) => ({ authorization: `Bearer ${t}` });
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
const post = (body: string, t = "dev-t", extra: Record<string, string> = {}) =>
  new Request("http://x/", { method: "POST", body, headers: { ...auth(t), ...extra } });

describe("worker routes", () => {
  beforeEach(() => {
    process.env.FACTORY_SECRET_KEY = randomBytes(32).toString("base64");
    process.env.FACTORY_DATA_DIR = mkdtempSync(join(tmpdir(), "factory-"));
    process.env.FACTORY_WORKER_TOKEN_OPS = "ops-t";
    process.env.FACTORY_WORKER_TOKEN_DEV = "dev-t";
    process.env.FACTORY_POLL_TIMEOUT_MS = "10";
    setDbForTests(openTestDb());
  });
  afterEach(() => {
    setDbForTests(undefined);
    resetHooksForTests();
    for (const k of ["SECRET_KEY", "DATA_DIR", "WORKER_TOKEN_OPS", "WORKER_TOKEN_DEV", "POLL_TIMEOUT_MS", "MAX_TRANSCRIPT_BYTES", "MAX_BUNDLE_BYTES"])
      delete process.env[`FACTORY_${k}`];
  });

  const getNext = (role: string, t: string) =>
    next(new Request(`http://x/api/worker/next?role=${role}`, { headers: auth(t) }));

  it("next returns 204 when claude token unset", async () => {
    enqueue("feature", {});
    expect((await getNext("dev", "dev-t")).status).toBe(204);
  });

  it("next hands out a rendered job once the token is set", async () => {
    setSetting("claude_oauth_token", "tok");
    const j = enqueue("feature", { a: 1 });
    const res = await getNext("dev", "dev-t");
    const { job } = await res.json();
    expect(job).toMatchObject({ id: j.id, kind: "feature", payload: { a: 1 }, claude: { oauthToken: "tok", maxTurns: 200 } });
  });

  it("dev token cannot claim ops job", async () => {
    setSetting("claude_oauth_token", "tok");
    const j = enqueue("ops", {});
    expect((await getNext("ops", "dev-t")).status).toBe(403);
    expect((await getNext("dev", "dev-t")).status).toBe(204);
    expect(getJob(j.id)?.status).toBe("queued");
    const res = await transcript(post("x", "dev-t"), ctx(j.id));
    expect(res.status).toBe(403);
    expect((await transcript(post("x", "dev-t"), ctx("nope"))).status).toBe(404);
    expect((await transcript(post("x", "bad"), ctx(j.id))).status).toBe(401);
  });

  it("transcript appends lines in order", async () => {
    const j = enqueue("feature", {});
    claimNext("dev");
    await transcript(post('{"n":1}\n'), ctx(j.id));
    await transcript(post('{"n":2}'), ctx(j.id));
    const file = readFileSync(join(process.env.FACTORY_DATA_DIR!, "transcripts", `${j.id}.jsonl`), "utf8");
    expect(file).toBe('{"n":1}\n{"n":2}\n');
  });

  it("finish paused sets resumeAt, failed keeps error as summary", async () => {
    const j = enqueue("feature", {});
    claimNext("dev");
    await finishRoute(post(JSON.stringify({ status: "paused", resumeAt: 9 })), ctx(j.id));
    expect(getJob(j.id)).toMatchObject({ status: "paused", resumeAt: 9 });
    claimNext("dev", 10);
    await finishRoute(post(JSON.stringify({ status: "failed", error: "kaputt" })), ctx(j.id));
    expect(getJob(j.id)).toMatchObject({ status: "failed", summary: "kaputt", outcome: "error" });
  });

  it("next returns 401 without token", async () => {
    expect((await next(new Request("http://x/api/worker/next?role=dev"))).status).toBe(401);
  });

  it("oversize transcript is rejected with 413", async () => {
    process.env.FACTORY_MAX_TRANSCRIPT_BYTES = "5";
    const j = enqueue("feature", {});
    claimNext("dev");
    expect((await transcript(post("123456789"), ctx(j.id))).status).toBe(413);
  });

  it("oversize bundle is rejected with 413 and leaves no file", async () => {
    process.env.FACTORY_MAX_BUNDLE_BYTES = "5";
    const j = enqueue("feature", {});
    claimNext("dev");
    expect((await bundle(post("123456789"), ctx(j.id))).status).toBe(413);
    expect(existsSync(join(process.env.FACTORY_DATA_DIR!, "bundles", `${j.id}.bundle`))).toBe(false);
    process.env.FACTORY_MAX_BUNDLE_BYTES = "50";
    expect((await bundle(post("1234"), ctx(j.id))).status).toBe(204);
  });

  it("the job token reports for its own running job and opens nothing else", async () => {
    setSetting("claude_oauth_token", "tok");
    const other = enqueue("feature", {});
    const res = await getNext("dev", "dev-t");
    const { job } = await res.json();
    expect(job.id).toBe(other.id);
    expect(job.token).toMatch(/^[\w-]{32,}$/);
    expect(getJob(job.id)!.jobTokenHash).not.toContain(job.token);
    const mine = (body: string) => post(body, job.token);

    expect((await report(mine(JSON.stringify({ outcome: "pr", summary: "s" })), ctx(job.id))).status).toBe(204);
    expect((await getNext("dev", job.token)).status).toBe(401);
    expect((await finishRoute(mine(JSON.stringify({ status: "done" })), ctx(job.id))).status).toBe(401);
    expect((await bundle(mine("B"), ctx(job.id))).status).toBe(401);
    expect((await transcript(mine("{}"), ctx(job.id))).status).toBe(401);

    const second = enqueue("feature", {});
    getDb().update(jobs).set({ status: "running", jobTokenHash: "x" }).where(eq(jobs.id, second.id)).run();
    expect((await report(mine(JSON.stringify({ outcome: "pr", summary: "fremd" })), ctx(second.id))).status).toBe(401);
    expect(getJob(second.id)!.summary).toBeNull();
    // the role token may still report (the worker's own error path)
    expect((await report(post(JSON.stringify({ outcome: "pr", summary: "s" })), ctx(second.id))).status).toBe(204);
  });

  it("a review report needs a verdict of merge, hold or adjust", async () => {
    const j = enqueue("update_review", {});
    claimNext("dev");
    const rep = (details?: object) => report(post(JSON.stringify({ outcome: "review", summary: "s", details })), ctx(j.id));
    expect((await rep()).status).toBe(400);
    expect((await rep({ body: "b" })).status).toBe(400);
    expect((await rep({ verdict: "yes" })).status).toBe(400);
    expect(getJob(j.id)!.summary).toBeNull();
    expect((await rep({ verdict: "adjust", body: "b" })).status).toBe(204);
    expect(JSON.parse(getJob(j.id)!.result!)).toEqual({ details: { verdict: "adjust", body: "b" } });
  });

  it("bundle and transcript only for a running job", async () => {
    const j = enqueue("feature", {});
    expect((await bundle(post("B"), ctx(j.id))).status).toBe(409);
    expect((await transcript(post("{}"), ctx(j.id))).status).toBe(409);
  });

  it("finish and report on a non-running job return 409", async () => {
    const j = enqueue("feature", {});
    claimNext("dev");
    expect((await finishRoute(post(JSON.stringify({ status: "done" })), ctx(j.id))).status).toBe(204);
    expect((await finishRoute(post(JSON.stringify({ status: "done" })), ctx(j.id))).status).toBe(409);
    expect((await report(post(JSON.stringify({ outcome: "a", summary: "b" })), ctx(j.id))).status).toBe(409);
  });
});
