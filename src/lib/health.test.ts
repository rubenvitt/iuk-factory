import { randomBytes } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openTestDb, setDbForTests } from "@/lib/db";
import { healthResponse, markPolled, resetPollsForTests } from "@/lib/health";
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
  it("is unhealthy without escalation URL or a polling ops worker", async () => {
    markPolled("ops", NOW);
    let res = healthResponse(NOW);
    expect(res.status).toBe(503);
    expect((await res.json()).reason).toMatch(/ntfy/);

    setSetting("ntfy_url", "https://ntfy.example/t");
    res = healthResponse(NOW + 11 * 60_000);
    expect(res.status).toBe(503);
    expect((await res.json()).reason).toMatch(/Ops-Worker/);

    markPolled("ops", NOW + 11 * 60_000);
    expect(healthResponse(NOW + 12 * 60_000).status).toBe(200);
  });

  it("gives a freshly started web ten minutes before it expects a poll", () => {
    setSetting("ntfy_url", "https://ntfy.example/t");
    resetPollsForTests(NOW);
    expect(healthResponse(NOW + 9 * 60_000).status).toBe(200);
    expect(healthResponse(NOW + 11 * 60_000).status).toBe(503);
  });
});
