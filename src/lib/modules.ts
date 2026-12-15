import { getSetting } from "./settings";

const TTL_MS = 60 * 60_000;
let cache: { at: number; names: string[] } | undefined;

/** Test seam. */
export function resetModulesCacheForTests(): void {
  cache = undefined;
}

/** Directory names under `src/app/m` of the suite repo on main (public repo, no auth), cached 1 h. */
export async function listModules(now = Date.now()): Promise<string[]> {
  if (cache && now - cache.at < TTL_MS) return cache.names;
  try {
    const res = await fetch(`https://api.github.com/repos/${getSetting("suite_repo")}/contents/src/app/m?ref=main`, {
      headers: { accept: "application/vnd.github+json" },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const items = (await res.json()) as { type: string; name: string }[];
    cache = { at: now, names: items.filter((i) => i.type === "dir").map((i) => i.name) };
    return cache.names;
  } catch (err) {
    if (cache) return cache.names; // stale beats nothing
    throw new Error(`Die Modulliste konnte nicht von GitHub geladen werden: ${(err as Error).message}`);
  }
}
