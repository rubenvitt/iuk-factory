import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openTestDb, setDbForTests } from "@/lib/db";
import { claimNext, enqueue, getJob } from "@/lib/jobs";
import { setSetting } from "@/lib/settings";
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
    for (const k of ["SECRET_KEY", "DATA_DIR", "WORKER_TOKEN_OPS", "WORKER_TOKEN_DEV", "POLL_TIMEOUT_MS"])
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
});
