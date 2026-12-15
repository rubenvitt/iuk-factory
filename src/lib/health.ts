import { and, eq, gte } from "drizzle-orm";
import { getDb } from "./db";
import { jobs } from "./db/schema";
import type { Role } from "./jobs";
import { isSet } from "./settings";

const POLL_STALE_MS = 10 * 60_000;
// a running ops job does not poll (up to 20 min) but heartbeats every 60 s
export const HEARTBEAT_STALE_MS = 3 * 60_000;

// In memory: a restarted web counts as "just polled", so it gets the full window before it reports a missing worker.
let lastPoll: Record<Role, number> = { ops: Date.now(), dev: Date.now() };

export function markPolled(role: Role, now = Date.now()): void {
  lastPoll[role] = now;
}

/** Test seam: every role last polled at `at`. */
export function resetPollsForTests(at: number): void {
  lastPoll = { ops: at, dev: at };
}

function opsWorkerAlive(now: number): boolean {
  if (now - lastPoll.ops <= POLL_STALE_MS) return true;
  return !!getDb()
    .select({ id: jobs.id })
    .from(jobs)
    .where(and(eq(jobs.role, "ops"), eq(jobs.status, "running"), gte(jobs.heartbeatAt, now - HEARTBEAT_STALE_MS)))
    .get();
}

/** Why the factory cannot handle alerts right now; empty when ready. */
export function readinessProblems(now = Date.now()): string[] {
  const problems: string[] = [];
  if (!isSet("ntfy_url").set) problems.push("Keine Eskalations-URL (ntfy) eingerichtet");
  if (!opsWorkerAlive(now)) problems.push("Ops-Worker fragt seit über 10 Minuten nicht nach Jobs und bearbeitet keinen");
  return problems;
}

/** Liveness for Docker and rollouts: the web process answers. Never depends on workers or settings. */
export function healthResponse(): Response {
  return Response.json({ status: "ok", version: process.env.GIT_SHA ?? "dev" });
}

/** Readiness for factory-watch on the host: 503 with reasons when alerts would not be handled. */
export function readyResponse(now = Date.now()): Response {
  const reasons = readinessProblems(now);
  const version = process.env.GIT_SHA ?? "dev";
  return reasons.length
    ? Response.json({ status: "error", reasons, version }, { status: 503 })
    : Response.json({ status: "ok", version });
}
