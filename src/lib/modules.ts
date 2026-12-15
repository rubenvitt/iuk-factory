import { getSetting } from "./settings";

export type Module = { key: string; title: string };

const TTL_MS = 60 * 60_000;
let cache: { at: number; modules: Module[] } | undefined;

/** Test seam. */
export function resetModulesCacheForTests(): void {
  cache = undefined;
}

/** shortcut: regex over `key: "…", title: "…"`, not a TS parse; breaks if the registry changes that shape. */
export function parseRegistry(src: string): Module[] {
  return [...src.matchAll(/\bkey:\s*"([^"]+)",\s*title:\s*"([^"]+)"/g)].map((m) => ({ key: m[1], title: m[2] }));
}

/** All modules of the suite registry on main (public repo, no auth), cached 1 h. */
async function fetchModules(now: number): Promise<Module[]> {
  if (cache && now - cache.at < TTL_MS) return cache.modules;
  try {
    const res = await fetch(`https://raw.githubusercontent.com/${getSetting("suite_repo")}/main/src/core/registry.ts`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const modules = parseRegistry(await res.text());
    if (modules.length === 0) throw new Error("keine Module in der Registry gefunden");
    cache = { at: now, modules };
    return modules;
  } catch (err) {
    if (cache) return cache.modules; // stale beats nothing
    throw new Error(`Die Modulliste konnte nicht von GitHub geladen werden: ${(err as Error).message}`);
  }
}

/** Selectable modules: the registry minus the keys in setting `module_exclude`. */
export async function listModules(now = Date.now()): Promise<Module[]> {
  const excluded = new Set(getSetting("module_exclude").split(",").map((k) => k.trim()).filter(Boolean));
  return (await fetchModules(now)).filter((m) => !excluded.has(m.key));
}

/** key -> title for display, including hidden modules (old requests keep their title); empty when GitHub is unreachable. */
export async function moduleTitles(now = Date.now()): Promise<Record<string, string>> {
  try {
    return Object.fromEntries((await fetchModules(now)).map((m) => [m.key, m.title]));
  } catch {
    return {};
  }
}
