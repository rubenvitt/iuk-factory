import { randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { getDb, openTestDb, setDbForTests } from "./db";
import { settings } from "./db/schema";
import { getSetting, isSet, setSetting } from "./settings";

describe("settings", () => {
  beforeEach(() => {
    process.env.FACTORY_SECRET_KEY = randomBytes(32).toString("base64");
    setDbForTests(openTestDb());
  });
  afterEach(() => {
    setDbForTests(undefined);
    delete process.env.FACTORY_SECRET_KEY;
    delete process.env.FACTORY_NTFY_URL;
    delete process.env.FACTORY_QUOTA_DEFAULT;
  });

  it("liefert den Default, wenn nichts gesetzt ist", () => {
    expect(getSetting("quota_default")).toBe(2);
    expect(getSetting("suite_repo")).toBe("rubenvitt/iuk-suite");
    expect(isSet("quota_default")).toEqual({ set: false });
  });

  it("speichert Geheimnisse verschlüsselt", () => {
    setSetting("ntfy_url", "https://ntfy.example/topic");
    const raw = getDb().select().from(settings).where(eq(settings.key, "ntfy_url")).get()!;
    expect(raw.value).not.toContain("ntfy.example");
    expect(raw.secret).toBe(1);
    expect(getSetting("ntfy_url")).toBe("https://ntfy.example/topic");
    expect(isSet("ntfy_url").set).toBe(true);
  });

  it("wandelt Zahlen-Schlüssel um und überschreibt", () => {
    setSetting("quota_default", "5");
    setSetting("quota_default", 7);
    expect(getSetting("quota_default")).toBe(7);
  });

  it("fällt auf FACTORY_<KEY> zurück; DB gewinnt", () => {
    process.env.FACTORY_NTFY_URL = "https://env.example";
    process.env.FACTORY_QUOTA_DEFAULT = "4";
    expect(getSetting("ntfy_url")).toBe("https://env.example");
    expect(getSetting("quota_default")).toBe(4);
    expect(isSet("ntfy_url")).toEqual({ set: true });
    setSetting("ntfy_url", "https://db.example");
    expect(getSetting("ntfy_url")).toBe("https://db.example");
  });
});
