import { randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { getDb, openTestDb, setDbForTests } from "@/lib/db";
import { jobs } from "@/lib/db/schema";
import { healthResponse, markPolled, readyResponse, resetPollsForTests } from "@/lib/health";
import { claimNext, enqueue } from "@/lib/jobs";
import { setSetting } from "@/lib/settings";

const NOW = 1_000_000_000;
beforeEach(() => {
  process.env.FACTORY_SECRET_KEY = randomBytes(32).toString("base64");
  setDbForTests(openTestDb());
  resetPollsForTests(NOW - 60 * 60_000);
});
afterEach(() => {
  setDbForTests(undefined);
  delete process.env.FACTORY_SECRET_KEY;
});

describe("health", () => {
  it("liveness is always 200", () => {
    expect(healthResponse().status).toBe(200);
  });

  it("not ready without escalation URL", async () => {
    markPolled("ops", NOW);
    const res = readyResponse(NOW);
    expect(res.status).toBe(503);
    expect((await res.json()).reasons).toEqual([expect.stringMatching(/ntfy/)]);
  });

  it("not ready without a poll and without a running ops job, ready after a poll", async () => {
    setSetting("ntfy_url", "https://ntfy.example/t");
    const res = readyResponse(NOW);
    expect(res.status).toBe(503);
    expect((await res.json()).reasons).toEqual([expect.stringMatching(/Ops-Worker/)]);
    markPolled("ops", NOW - 9 * 60_000);
    expect(readyResponse(NOW).status).toBe(200);
  });

  it("a running ops job with a fresh heartbeat counts as alive", () => {
    setSetting("ntfy_url", "https://ntfy.example/t");
    const j = enqueue("ops", {});
    claimNext("ops", NOW - 15 * 60_000);
    getDb().update(jobs).set({ heartbeatAt: NOW - 2 * 60_000 }).where(eq(jobs.id, j.id)).run();
    expect(readyResponse(NOW).status).toBe(200);
    getDb().update(jobs).set({ heartbeatAt: NOW - 4 * 60_000 }).where(eq(jobs.id, j.id)).run();
    expect(readyResponse(NOW).status).toBe(503);
  });

  it("gives a freshly started web ten minutes before it expects a poll", () => {
    setSetting("ntfy_url", "https://ntfy.example/t");
    resetPollsForTests(NOW);
    expect(readyResponse(NOW + 9 * 60_000).status).toBe(200);
    expect(readyResponse(NOW + 11 * 60_000).status).toBe(503);
  });
});
