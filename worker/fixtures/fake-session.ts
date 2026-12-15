import { readFileSync } from "node:fs";
import type { FinishBody, Session } from "../api.ts";

/** Session stand-in for tests: records finish calls, uploaded bundles and transcript lines. */
export function fakeSession(env: Record<string, string> = {}) {
  const calls = { finish: [] as FinishBody[], bundles: [] as Buffer[], lines: [] as string[] };
  const session: Session = {
    env,
    onLine: (l) => void calls.lines.push(l),
    uploadBundle: async (f) => void calls.bundles.push(readFileSync(f)),
    finish: async (b) => void calls.finish.push(b),
  };
  return { session, calls };
}
