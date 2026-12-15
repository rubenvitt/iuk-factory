import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { getDb, openTestDb, setDbForTests } from "./db";
import { jobs } from "./db/schema";
import { claimNext, enqueue, finish, getJob, reapStale, registerFinishHook } from "./jobs";

describe("jobs", () => {
  beforeEach(() => setDbForTests(openTestDb()));
  afterEach(() => setDbForTests(undefined));

  it("claimNext returns oldest queued job of role", () => {
    const a = enqueue("feature", {});
    getDb().update(jobs).set({ createdAt: 1 }).where(eq(jobs.id, a.id)).run();
    enqueue("feature", {});
    enqueue("ops", {});
    const got = claimNext("dev");
    expect(got?.id).toBe(a.id);
    expect(got?.status).toBe("running");
    expect(got?.heartbeatAt).not.toBeNull();
  });

  it("ops role claims nothing while another ops job runs", () => {
    enqueue("ops", {});
    enqueue("ops", {});
    expect(claimNext("ops")).not.toBeNull();
    expect(claimNext("ops")).toBeNull();
  });

  it("paused job is claimed again after resumeAt", async () => {
    const j = enqueue("feature", {});
    claimNext("dev");
    await finish(j.id, { status: "paused", resumeAt: 5000 });
    expect(claimNext("dev", 4000)).toBeNull();
    expect(claimNext("dev", 5000)?.id).toBe(j.id);
  });

  it("reaper fails stale running job", async () => {
    const hook = vi.fn(async () => {});
    registerFinishHook("update_sweep", hook);
    const j = enqueue("update_sweep", {});
    claimNext("dev", 1_000);
    expect(await reapStale(1_000 + 9 * 60_000)).toBe(0);
    expect(await reapStale(1_000 + 11 * 60_000)).toBe(1);
    expect(getJob(j.id)).toMatchObject({ status: "failed", outcome: "worker_lost" });
    expect(hook).toHaveBeenCalledOnce();
  });

  it("a failing hook does not lose the state change", async () => {
    registerFinishHook("update_review", async () => {
      throw new Error("boom");
    });
    vi.spyOn(console, "error").mockImplementation(() => {});
    const j = enqueue("update_review", {});
    claimNext("dev");
    await finish(j.id, { status: "done", outcome: "ok" });
    expect(getJob(j.id)).toMatchObject({ status: "done", outcome: "ok" });
  });
});
