import { randomBytes } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openTestDb, setDbForTests } from "@/lib/db";
import { resetPollsForTests } from "@/lib/health";
import { setSetting } from "@/lib/settings";
import { GET } from "./route";

describe("GET /api/health", () => {
  beforeEach(() => {
    process.env.FACTORY_SECRET_KEY = randomBytes(32).toString("base64");
    setDbForTests(openTestDb());
    resetPollsForTests(Date.now());
  });
  afterEach(() => {
    setDbForTests(undefined);
    delete process.env.FACTORY_SECRET_KEY;
  });

  it("antwortet mit 200 und status ok", async () => {
    setSetting("ntfy_url", "https://ntfy.example/t");
    const res = GET();
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ status: "ok" });
  });

  it("antwortet mit 503 und Grund, solange Eskalation nicht eingerichtet ist", async () => {
    const res = GET();
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ status: "error", reason: expect.stringContaining("ntfy") });
  });
});
