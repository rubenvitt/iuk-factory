import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { getDb, openTestDb, setDbForTests } from "./db";
import { jobs } from "./db/schema";
import { claimNext, claimWithWait, enqueue, finish, getJob, reapStale, registerFinishHook, resetHooksForTests } from "./jobs";

describe("jobs", () => {
  beforeEach(() => setDbForTests(openTestDb()));
  afterEach(() => {
    setDbForTests(undefined);
    resetHooksForTests();
    vi.restoreAllMocks();
  });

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

  it("dev role claims nothing while another dev job runs", () => {
    enqueue("feature", {});
    enqueue("update_review", {});
    expect(claimNext("dev")).not.toBeNull();
    expect(claimNext("dev")).toBeNull();
  });

  it("every claim mints a fresh job token and stores only its hash", () => {
    const j = enqueue("feature", {});
    const first = claimNext("dev")!;
    expect(first.token).toHaveLength(43);
    expect(getJob(j.id)!.jobTokenHash).toMatch(/^[0-9a-f]{64}$/);
    getDb().update(jobs).set({ status: "queued" }).run();
    expect(claimNext("dev")!.token).not.toBe(first.token);
  });

  it("paused job is claimed again after resumeAt", async () => {
    const j = enqueue("feature", {});
    claimNext("dev");
    await finish(j.id, { status: "paused", resumeAt: 5000 });
    expect(claimNext("dev", 4000)).toBeNull();
    expect(claimNext("dev", 5000)?.id).toBe(j.id);
  });

  it("a job pauses at most three times, then fails", async () => {
    const j = enqueue("feature", {});
    for (let i = 1; i <= 3; i++) {
      claimNext("dev", i * 1000);
      expect((await finish(j.id, { status: "paused", resumeAt: i * 1000 + 1 }))?.status).toBe("paused");
    }
    claimNext("dev", 5000);
    expect(await finish(j.id, { status: "paused", resumeAt: 6000, costUsd: 1.5 })).toMatchObject({ status: "failed", summary: "Limit-Pause zu oft", costUsd: 1.5 });
    expect(getJob(j.id)?.status).toBe("failed");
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

  it("finish twice runs hooks once and the second call returns null", async () => {
    const hook = vi.fn(async () => {});
    registerFinishHook("feature", hook);
    const j = enqueue("feature", {});
    claimNext("dev");
    expect(await finish(j.id, { status: "done" })).not.toBeNull();
    expect(await finish(j.id, { status: "failed" })).toBeNull();
    expect(hook).toHaveBeenCalledOnce();
    expect(getJob(j.id)?.status).toBe("done");
  });

  it("finish after reaper does not re-run hooks", async () => {
    const hook = vi.fn(async () => {});
    registerFinishHook("feature", hook);
    const j = enqueue("feature", {});
    claimNext("dev", 0);
    await reapStale(11 * 60_000);
    expect(await finish(j.id, { status: "done" })).toBeNull();
    expect(hook).toHaveBeenCalledOnce();
    expect(getJob(j.id)?.outcome).toBe("worker_lost");
  });

  it("paused runs no hooks", async () => {
    const hook = vi.fn(async () => {});
    registerFinishHook("feature", hook);
    const j = enqueue("feature", {});
    claimNext("dev");
    await finish(j.id, { status: "paused", resumeAt: 1 });
    expect(hook).not.toHaveBeenCalled();
  });

  it("claimWithWait never claims when already aborted", async () => {
    enqueue("feature", {});
    const ac = new AbortController();
    ac.abort();
    expect(await claimWithWait("dev", 50, 10, ac.signal)).toBeNull();
    expect(claimNext("dev")).not.toBeNull();
  });
});
