import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDb, openTestDb, setDbForTests } from "./db";
import { incidents, jobs } from "./db/schema";
import { claimNext, enqueue } from "./jobs";
import { setSetting } from "./settings";
import { resetSchedulerForTests, tick } from "./scheduler";

const gh = vi.hoisted(() => vi.fn());
const ntfy = vi.hoisted(() => vi.fn());
vi.mock("./github/app", () => ({ gh, isInstalled: () => true }));
vi.mock("./ntfy", () => ({ sendNtfy: ntfy }));

const kinds = (k: string) => getDb().select().from(jobs).all().filter((j) => j.kind === k);
const pr = (sha: string) => ({ number: 7, title: "Bump x", html_url: "u", head: { sha }, user: { login: "dependabot[bot]" } });
// 2026-12-14 is a Monday; 03:30 Berlin (CET) = 02:30 UTC
const MON_0330 = Date.UTC(2026, 11, 14, 2, 30);

describe("scheduler", () => {
  beforeEach(() => {
    setDbForTests(openTestDb());
    resetSchedulerForTests();
    gh.mockReset().mockResolvedValue([]);
    ntfy.mockReset();
  });
  afterEach(() => setDbForTests(undefined));

  it("dependabot pr is enqueued once per head sha", async () => {
    setSetting("suite_repo", "o/a");
    setSetting("server_repo", "o/b");
    gh.mockImplementation(async (path: string) => (path.includes("o/a") ? [pr("s1")] : []));
    await tick(1_000_000);
    await tick(1_000_000 + 16 * 60_000);
    expect(kinds("update_review")).toHaveLength(1);
    gh.mockImplementation(async (path: string) => (path.includes("o/a") ? [pr("s2")] : []));
    await tick(1_000_000 + 32 * 60_000);
    expect(kinds("update_review")).toHaveLength(2);
    gh.mockResolvedValue([]);
    await tick(1_000_000 + 48 * 60_000);
    expect(JSON.parse((await import("./settings")).getSetting("reviewed_prs"))).toEqual([]);
  });

  it("sweep runs once per week at configured hour", async () => {
    await tick(MON_0330 - 3_600_000); // 02:30 Berlin, too early
    expect(kinds("update_sweep")).toHaveLength(0);
    await tick(MON_0330);
    await tick(MON_0330 + 20 * 60_000);
    expect(kinds("update_sweep")).toHaveLength(1);
    await tick(MON_0330 + 7 * 86_400_000);
    expect(kinds("update_sweep")).toHaveLength(2);
  });

  it("token expiry warns once", async () => {
    const now = Date.UTC(2026, 11, 15);
    setSetting("claude_token_set_at", String(now - 340 * 86_400_000));
    await tick(now);
    await tick(now + 60_000);
    expect(ntfy).toHaveBeenCalledTimes(1);
  });

  it("persists reviewed prs per repo when a later repo fails", async () => {
    setSetting("suite_repo", "o/a");
    setSetting("server_repo", "o/b");
    gh.mockImplementation(async (path: string) => {
      if (path.includes("o/a")) return [pr("s1")];
      throw new Error("boom");
    });
    vi.spyOn(console, "error").mockImplementation(() => {});
    await tick(1_000_000);
    await tick(1_000_000 + 16 * 60_000);
    expect(kinds("update_review")).toHaveLength(1);
  });

  it("a tick while another is pending is a no-op", async () => {
    let release!: (v: unknown[]) => void;
    gh.mockReturnValue(new Promise((r) => (release = r)));
    const first = tick(1_000_000);
    await new Promise((r) => setTimeout(r, 20)); // let the first tick reach the pending gh call
    await tick(1_000_000 + 16 * 60_000);
    expect(gh).toHaveBeenCalledTimes(1);
    release([]);
    await first;
  });

  it("fails queued ops jobs the worker does not take within 5 min and escalates their incident", async () => {
    vi.stubEnv("FACTORY_NTFY_URL", "https://ntfy.test/t");
    const t = Date.now();
    getDb().insert(incidents).values({ id: "i1", fingerprint: "f", source: "s", title: "Platte voll", createdAt: t, updatedAt: t }).run();
    const job = enqueue("ops", { incidentId: "i1" }, { incidentId: "i1" });
    await tick(t + 4 * 60_000);
    expect(kinds("ops")[0].status).toBe("queued");
    await tick(t + 6 * 60_000);
    expect(kinds("ops")[0]).toMatchObject({ id: job.id, status: "failed", summary: "Ops-Worker nimmt nicht an", finalized: 1 });
    expect(getDb().select().from(incidents).get()!.status).toBe("escalated");
    expect(ntfy).toHaveBeenCalledOnce();
    expect(ntfy.mock.calls[0][0]).toMatchObject({ title: "iuk-server: Platte voll", body: "Ops-Worker nimmt nicht an" });
    vi.unstubAllEnvs();
  });

  it("a busy ops worker (fresh heartbeat) keeps the queue; once it goes silent the queue fails", async () => {
    vi.stubEnv("FACTORY_NTFY_URL", "https://ntfy.test/t");
    vi.stubEnv("FACTORY_CLAUDE_OAUTH_TOKEN", "tok");
    const t = Date.now();
    getDb().insert(incidents).values({ id: "i1", fingerprint: "f", source: "s", title: "A", createdAt: t, updatedAt: t }).run();
    const running = enqueue("ops", { incidentId: "i1" }, { incidentId: "i1" });
    claimNext("ops", t);
    const waiting = enqueue("ops", { incidentId: "i1" }, { incidentId: "i1" });
    getDb().update(jobs).set({ heartbeatAt: t + 5 * 60_000 }).where(eq(jobs.id, running.id)).run();
    await tick(t + 6 * 60_000);
    expect(getDb().select().from(jobs).where(eq(jobs.id, waiting.id)).get()!.status).toBe("queued");
    await tick(t + 9 * 60_000);
    expect(getDb().select().from(jobs).where(eq(jobs.id, waiting.id)).get()).toMatchObject({ status: "failed", summary: "Ops-Worker nimmt nicht an" });
    vi.unstubAllEnvs();
  });

  it("token warning turns into one expired notice after a year", async () => {
    const now = Date.UTC(2026, 11, 15);
    setSetting("claude_token_set_at", String(now - 370 * 86_400_000));
    await tick(now);
    await tick(now + 40 * 86_400_000);
    expect(ntfy).toHaveBeenCalledTimes(1);
    expect(ntfy.mock.calls[0][0].body).toBe("Claude-Token ist abgelaufen");
  });
});
