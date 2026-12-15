import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { getDb, openTestDb, setDbForTests } from "./db";
import { jobs, requests, users } from "./db/schema";
import { claimNext, finish } from "./jobs";
import { resetModulesCacheForTests } from "./modules";
import { globalLeft, quotaFor } from "./quota";
import { cancelRequest, QuotaError, submitRequest } from "./requests";
import { setSetting } from "./settings";
import { weekKey } from "./time";

const NOW = new Date("2026-12-15T10:00:00Z");
const input = { title: "Neuer Filter", description: "Bitte einen Filter für die Liste ergänzen.", module: "wartung" };

function addUser(id: string, extra: Partial<typeof users.$inferInsert> = {}) {
  getDb().insert(users).values({ id, email: `${id}@x`, name: id, ...extra }).run();
}

beforeEach(() => {
  setDbForTests(openTestDb());
  resetModulesCacheForTests();
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response('{ key: "wartung", title: "Gerätewartung" }, { key: "alpha", title: "Alpha" }')));
  addUser("u1");
});
afterEach(() => {
  setDbForTests(undefined);
  vi.unstubAllGlobals();
});

describe("quota", () => {
  it("quota counts only this week and not refunded", async () => {
    const mk = (weekKeyV: string, refunded = 0) =>
      getDb().insert(requests).values({ id: crypto.randomUUID(), userId: "u1", title: "t", description: "d", createdAt: 0, weekKey: weekKeyV, refunded }).run();
    mk(weekKey(NOW));
    mk(weekKey(NOW), 1);
    mk("2026-W01");
    expect(quotaFor("u1", NOW)).toEqual({ limit: 2, used: 1, left: 1 });
    expect(globalLeft(NOW)).toBe(9);
  });
  it("override beats default", () => {
    addUser("u2", { quotaOverride: 5 });
    expect(quotaFor("u2", NOW).limit).toBe(5);
  });
});

describe("submitRequest", () => {
  it("creates request and feature job", async () => {
    const r = await submitRequest("u1", input, NOW);
    const job = getDb().select().from(jobs).where(eq(jobs.requestId, r.id)).get();
    expect(job?.kind).toBe("feature");
    expect(JSON.parse(job!.payload)).toEqual({ requestId: r.id });
  });
  it("submit rejects when user quota used", async () => {
    await submitRequest("u1", input, NOW);
    await submitRequest("u1", input, NOW);
    await expect(submitRequest("u1", input, NOW)).rejects.toThrow("Dein Kontingent für diese Woche ist aufgebraucht.");
  });
  it("submit rejects when global quota used", async () => {
    setSetting("quota_global", 1);
    addUser("u2");
    await submitRequest("u2", input, NOW);
    const err = await submitRequest("u1", input, NOW).catch((e) => e);
    expect(err).toBeInstanceOf(QuotaError);
    expect(err.message).toBe("Das Wochenkontingent aller Wünsche ist aufgebraucht.");
  });
  it("submit rejects unknown module", async () => {
    await expect(submitRequest("u1", { ...input, module: "gibts-nicht" }, NOW)).rejects.toThrow("Unbekanntes Modul");
  });
  it("submit rejects excluded module", async () => {
    await expect(submitRequest("u1", { ...input, module: "alpha" }, NOW)).rejects.toThrow("Unbekanntes Modul");
  });
  it("submit rejects bad lengths", async () => {
    await expect(submitRequest("u1", { ...input, title: "abc" }, NOW)).rejects.toThrow("Titel");
    await expect(submitRequest("u1", { ...input, description: "kurz" }, NOW)).rejects.toThrow("Beschreibung");
  });
  it("blocked user cannot submit", async () => {
    addUser("u3", { blocked: 1 });
    await expect(submitRequest("u3", input, NOW)).rejects.toThrow("gesperrt");
  });
});

it("claiming a feature job sets the request to building", async () => {
  const r = await submitRequest("u1", input, NOW);
  expect(r.status).toBe("queued");
  claimNext("dev");
  expect(getDb().select().from(requests).where(eq(requests.id, r.id)).get()!.status).toBe("building");
});

describe("feature finish hook", () => {
  async function run(finishInput: Parameters<typeof finish>[1]) {
    const r = await submitRequest("u1", input, NOW);
    const job = claimNext("dev")!;
    await finish(job.id, finishInput);
    return getDb().select().from(requests).where(eq(requests.id, r.id)).get()!;
  }
  it("pr_opened sets pr_open and url", async () => {
    const r = await run({ status: "done", outcome: "pr_opened", result: { prUrl: "https://github.com/a/b/pull/1" } });
    expect(r).toMatchObject({ status: "pr_open", prUrl: "https://github.com/a/b/pull/1", refunded: 0 });
  });
  it("unclear outcome refunds", async () => {
    const r = await run({ status: "done", outcome: "unclear", summary: "Welcher Filter?" });
    expect(r).toMatchObject({ status: "unclear", reason: "Welcher Filter?", refunded: 1 });
  });
  it("rejected_paths and worker_lost fail and refund", async () => {
    expect(await run({ status: "done", outcome: "rejected_paths" })).toMatchObject({ status: "failed", refunded: 1 });
    expect(await run({ status: "failed", outcome: "worker_lost" })).toMatchObject({ status: "failed", refunded: 1 });
  });
  it("paused job leaves request untouched", async () => {
    const r = await run({ status: "paused", resumeAt: Date.now() + 1000 });
    expect(r).toMatchObject({ status: "building", refunded: 0 });
  });
});

it("admin cancels a queued request: job cancelled, quota refunded", async () => {
  const r = await submitRequest("u1", input, NOW);
  cancelRequest(r.id);
  const req = getDb().select().from(requests).where(eq(requests.id, r.id)).get()!;
  expect(req).toMatchObject({ status: "cancelled", refunded: 1 });
  expect(getDb().select().from(jobs).where(eq(jobs.requestId, r.id)).get()!.status).toBe("cancelled");
  expect(quotaFor("u1", NOW).used).toBe(0);
  expect(() => cancelRequest(r.id)).toThrow(/nicht mehr/);
});

it("a request already being built cannot be cancelled", async () => {
  const r = await submitRequest("u1", input, NOW);
  claimNext("dev");
  expect(() => cancelRequest(r.id)).toThrow(/nicht mehr/);
  expect(getDb().select().from(requests).where(eq(requests.id, r.id)).get()!).toMatchObject({ status: "building", refunded: 0 });
});
