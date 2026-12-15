import { randomBytes } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openTestDb, setDbForTests } from "@/lib/db";
import { getSetting, isSet, setSetting, SETTINGS } from "@/lib/settings";
import { loadSettings, saveSettings } from "./actions";

const requireAdmin = vi.hoisted(() => vi.fn());
vi.mock("@/auth", () => ({ requireAdmin }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

beforeEach(() => {
  process.env.FACTORY_SECRET_KEY = randomBytes(32).toString("base64");
  setDbForTests(openTestDb());
  requireAdmin.mockReset().mockResolvedValue({ user: { id: "admin" }, role: "admin" });
});
afterEach(() => {
  setDbForTests(undefined);
  delete process.env.FACTORY_SECRET_KEY;
  delete process.env.FACTORY_NTFY_URL;
});

describe("settings actions", () => {
  it("settings action never returns secret values", async () => {
    process.env.FACTORY_NTFY_URL = "https://ntfy.example/geheim-topic";
    setSetting("github_app_private_key", "-----BEGIN PRIVATE KEY----- pem-geheim");
    setSetting("github_install_state", "state-geheim");
    const saved = await saveSettings({ claude_oauth_token: "  sk-ant-oat-geheim\n" });
    expect(saved).toEqual({ ok: true });
    expect(getSetting("claude_oauth_token")).toBe("sk-ant-oat-geheim");
    expect(Number(getSetting("claude_token_set_at"))).toBeGreaterThan(Date.now() - 5_000);

    const view = JSON.stringify(await loadSettings());
    for (const s of ["sk-ant-oat-geheim", "geheim-topic", "pem-geheim", "state-geheim"]) expect(view).not.toContain(s);
    expect(view).toContain("claude_oauth_token");
    expect(requireAdmin).toHaveBeenCalledTimes(2);
  });

  it("lists every setting key exactly once", async () => {
    const keys = (await loadSettings()).groups.flatMap((g) => g.items.map((i) => i.key));
    expect(keys.toSorted()).toEqual(Object.keys(SETTINGS).toSorted());
  });

  it("keeps a secret when its field is left empty", async () => {
    setSetting("ntfy_url", "https://ntfy.example/a");
    expect(await saveSettings({ ntfy_url: "", quota_default: "4" })).toEqual({ ok: true });
    expect(getSetting("ntfy_url")).toBe("https://ntfy.example/a");
    expect(getSetting("quota_default")).toBe(4);
  });

  it("rejects invalid numbers and internal keys without writing anything", async () => {
    const bad = await saveSettings({ quota_global: "20", quota_default: "-3" });
    expect(bad).toEqual({ ok: false, error: expect.stringMatching(/Kontingent je Nutzer.*0 bis 100/) });
    expect(isSet("quota_global").set).toBe(false);
    expect(await saveSettings({ github_install_state: "x" })).toEqual({ ok: false, error: expect.stringContaining("nicht änderbar") });
    expect(isSet("github_install_state").set).toBe(false);
  });

  it("reports invalid text settings without writing", async () => {
    const bad = await saveSettings({ quota_default: "4", protected_paths: "compose.yaml" });
    expect(bad).toEqual({ ok: false, error: expect.stringMatching(/Geschützte Pfade|Ein Glob.*\.github/) });
    expect(isSet("quota_default").set).toBe(false);
  });

  it("auto-merge takes only off, patch or minor", async () => {
    expect(getSetting("automerge")).toBe("minor");
    expect(await saveSettings({ automerge: "major" })).toEqual({ ok: false, error: expect.stringContaining("Auto-Merge") });
    expect(await saveSettings({ automerge: "patch" })).toEqual({ ok: true });
    expect(getSetting("automerge")).toBe("patch");
    const item = (await loadSettings()).groups.flatMap((g) => g.items).find((i) => i.key === "automerge");
    expect(item?.options?.map((o) => o.label)).toEqual(["Aus", "Nur Patch-Updates", "Patch- und Minor-Updates"]);
  });

  it("refuses non-admins", async () => {
    requireAdmin.mockRejectedValue(new Error("NEXT_HTTP_ERROR_FALLBACK;403"));
    await expect(saveSettings({ quota_default: "3" })).rejects.toThrow();
    expect(isSet("quota_default").set).toBe(false);
  });
});
