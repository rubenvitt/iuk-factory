import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { listModules, moduleTitles, parseRegistry, resetModulesCacheForTests } from "./modules";
import { openTestDb, setDbForTests } from "./db";
import { setSetting } from "./settings";

const SNIPPET = `export const REGISTRY = [
  { key: "radio", title: "Funkgeräte", icon: "x" },
  { key: "alpha",
    title: "Alpha" },
  { key: "wartung", title: "Gerätewartung", href: "/m/wartung" },
];`;

beforeEach(() => {
  setDbForTests(openTestDb());
  resetModulesCacheForTests();
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(SNIPPET)));
});
afterEach(() => {
  setDbForTests(undefined);
  vi.unstubAllGlobals();
});

describe("modules", () => {
  it("parses key and title", () => {
    expect(parseRegistry(SNIPPET)).toEqual([
      { key: "radio", title: "Funkgeräte" },
      { key: "alpha", title: "Alpha" },
      { key: "wartung", title: "Gerätewartung" },
    ]);
  });
  it("hides excluded keys but still titles them", async () => {
    expect((await listModules()).map((m) => m.key)).toEqual(["radio", "wartung"]);
    expect((await moduleTitles()).alpha).toBe("Alpha");
    setSetting("module_exclude", " radio , wartung");
    expect((await listModules()).map((m) => m.key)).toEqual(["alpha"]);
  });
  it("serves stale data when GitHub fails", async () => {
    await listModules(0);
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("down")));
    expect(await listModules(2 * 60 * 60_000)).toHaveLength(2);
  });
});
