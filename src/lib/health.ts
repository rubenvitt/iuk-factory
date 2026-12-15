import type { Role } from "./jobs";
import { isSet } from "./settings";

const POLL_STALE_MS = 10 * 60_000;

// In memory: a restarted web counts as "just polled", so it gets the full window before it reports a missing worker.
let lastPoll: Record<Role, number> = { ops: Date.now(), dev: Date.now() };

export function markPolled(role: Role, now = Date.now()): void {
  lastPoll[role] = now;
}

/** Test seam: every role last polled at `at`. */
export function resetPollsForTests(at: number): void {
  lastPoll = { ops: at, dev: at };
}

/** Why the factory cannot do its job right now, or null. factory-watch on the host alerts on a non-2xx. */
export function healthProblem(now = Date.now()): string | null {
  if (!isSet("ntfy_url").set) return "Keine Eskalations-URL (ntfy) eingerichtet";
  if (now - lastPoll.ops > POLL_STALE_MS) return "Ops-Worker fragt seit über 10 Minuten nicht nach Jobs";
  return null;
}

export function healthResponse(now = Date.now()): Response {
  const version = process.env.GIT_SHA ?? "dev";
  const reason = healthProblem(now);
  return reason ? Response.json({ status: "error", reason, version }, { status: 503 }) : Response.json({ status: "ok", version });
}
