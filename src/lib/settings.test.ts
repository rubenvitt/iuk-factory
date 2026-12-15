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

  it("lehnt ungültige Zahlen beim Schreiben ab", () => {
    for (const bad of ["", " ", "abc", "1.5", "1e2", "-1", "101", Number.NaN, Infinity])
      expect(() => setSetting("quota_default", bad)).toThrow(/ganze Zahl von 0 bis 100/);
    expect(() => setSetting("sweep_weekday", 0)).toThrow(/1 bis 7/);
    expect(() => setSetting("sweep_hour", "24")).toThrow(/0 bis 23/);
    expect(isSet("quota_default").set).toBe(false);
    setSetting("quota_default", " 3 ");
    expect(getSetting("quota_default")).toBe(3);
  });

  it("validiert Text-Einstellungen", () => {
    expect(() => setSetting("protected_paths", " \n ")).toThrow(/nicht leer/);
    expect(() => setSetting("protected_paths", "compose.yaml")).toThrow(/\.github\/\*\*/);
    setSetting("protected_paths", "compose.yaml\n.github/**");
    expect(() => setSetting("suite_repo", "")).toThrow(/owner\/name/);
    expect(() => setSetting("server_repo", "a b/c")).toThrow(/owner\/name/);
    setSetting("suite_repo", "o/a.b-c_d");
    expect(() => setSetting("prompt_ops", "  ")).toThrow(/nicht leer/);
    expect(() => setSetting("prompt_feature", "")).toThrow(/nicht leer/);
    expect(() => setSetting("ntfy_url", "ntfy.example")).toThrow(/http/);
    expect(() => setSetting("ntfy_url", "https://a b")).toThrow(/http/);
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
