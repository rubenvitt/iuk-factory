import { createHash, randomBytes } from "node:crypto";
import { and, asc, eq, gte, inArray, lt, lte, or, sql } from "drizzle-orm";
import { ensureHooksRegistered } from "./hooks";
import { getDb, newId } from "./db";
import { jobs, requests } from "./db/schema";
import { HEARTBEAT_STALE_MS } from "./health";

export type JobRow = typeof jobs.$inferSelect;
/** A freshly claimed job with the token its agent reports with (only the hash is stored). */
export type ClaimedJob = JobRow & { token: string };
export type Role = "ops" | "dev";
export type FinishInput = {
  status: "done" | "failed" | "paused";
  outcome?: string;
  summary?: string;
  costUsd?: number;
  result?: unknown;
  resumeAt?: number;
};

const STALE_MS = 10 * 60_000;
const MAX_PAUSES = 3;

export const roleOf = (kind: JobRow["kind"]): Role => (kind === "ops" ? "ops" : "dev");

type Hook = (job: JobRow) => Promise<void>;
const hooks = new Map<string, Hook[]>();

export function registerFinishHook(kind: JobRow["kind"], fn: Hook): void {
  hooks.set(kind, [...(hooks.get(kind) ?? []), fn]);
}

/** Test seam: drop all registered hooks. */
export function resetHooksForTests(): void {
  hooks.clear();
}

export function getJob(id: string): JobRow | undefined {
  return getDb().select().from(jobs).where(eq(jobs.id, id)).get();
}

export function enqueue(
  kind: JobRow["kind"],
  payload: unknown,
  links: { incidentId?: string; requestId?: string } = {},
): JobRow {
  return getDb()
    .insert(jobs)
    .values({
      id: newId(),
      kind,
      role: roleOf(kind),
      payload: JSON.stringify(payload),
      createdAt: Date.now(),
      incidentId: links.incidentId,
      requestId: links.requestId,
    })
    .returning()
    .get();
}

export const hashJobToken = (token: string) => createHash("sha256").update(token).digest("hex");

/** At most one running job per role; every claim (also a resume) mints a new job token. */
export function claimNext(role: Role, now = Date.now()): ClaimedJob | null {
  return getDb().transaction((tx) => {
    if (tx.select().from(jobs).where(and(eq(jobs.role, role), eq(jobs.status, "running"))).get()) return null;
    const next = tx
      .select()
      .from(jobs)
      .where(
        and(
          eq(jobs.role, role),
          or(eq(jobs.status, "queued"), and(eq(jobs.status, "paused"), lte(jobs.resumeAt, now))),
        ),
      )
      .orderBy(asc(jobs.createdAt), asc(jobs.id))
      .get();
    if (!next) return null;
    if (next.requestId)
      tx.update(requests).set({ status: "building" }).where(and(eq(requests.id, next.requestId), eq(requests.status, "queued"))).run();
    const token = randomBytes(32).toString("base64url");
    const row = tx
      .update(jobs)
      .set({ status: "running", startedAt: next.startedAt ?? now, heartbeatAt: now, resumeAt: null, jobTokenHash: hashJobToken(token) })
      .where(eq(jobs.id, next.id))
      .returning()
      .get();
    return { ...row, token };
  });
}

export function heartbeat(id: string, now = Date.now()): void {
  getDb().update(jobs).set({ heartbeatAt: now }).where(eq(jobs.id, id)).run();
}

const runningJob = (id: string) => and(eq(jobs.id, id), eq(jobs.status, "running"));

/** Only a running job can finish; returns null (no hooks) for any other state. */
export async function finish(id: string, input: FinishInput, now = Date.now()): Promise<JobRow | null> {
  if (input.status === "paused") {
    if (input.resumeAt === undefined) throw new Error("resumeAt fehlt");
    // a limit that never lifts (or a misdetection) must not park the job forever
    if ((getJob(id)?.pauseCount ?? 0) >= MAX_PAUSES) return finish(id, { status: "failed", summary: "Limit-Pause zu oft", costUsd: input.costUsd }, now);
    return (
      getDb()
        .update(jobs)
        .set({ status: "paused", resumeAt: input.resumeAt, pauseCount: sql`${jobs.pauseCount} + 1` })
        .where(runningJob(id))
        .returning()
        .get() ?? null
    );
  }
  const set: Partial<JobRow> = { status: input.status, finishedAt: now };
  if (input.outcome !== undefined) set.outcome = input.outcome;
  if (input.summary !== undefined) set.summary = input.summary;
  if (input.costUsd !== undefined) set.costUsd = input.costUsd;
  if (input.result !== undefined) set.result = JSON.stringify(input.result);
  // finalized = 0 until the hooks are through; a web restart in between is caught by replayUnfinalized
  const job = getDb().update(jobs).set({ ...set, finalized: 0 }).where(runningJob(id)).returning().get();
  if (!job) return null;
  return runHooks(job);
}

const finalizing = new Set<string>();

/** Runs the finish hooks of a terminal job and marks it finalized; hooks must be idempotent (replays). */
export async function runHooks(job: JobRow): Promise<JobRow> {
  if (finalizing.has(job.id)) return job;
  finalizing.add(job.id);
  try {
    ensureHooksRegistered();
    const before = { outcome: job.outcome, summary: job.summary, result: job.result };
    for (const hook of hooks.get(job.kind) ?? []) {
      try {
        await hook(job);
      } catch (err) {
        console.error(`Finish-Hook für Job ${job.id} fehlgeschlagen`, err);
      }
    }
    // hooks may rewrite outcome, summary and result for later hooks; persist what they changed
    const after = { outcome: job.outcome, summary: job.summary, result: job.result };
    const changed = Object.entries(after).some(([k, v]) => v !== before[k as keyof typeof before]);
    getDb().update(jobs).set({ ...(changed ? after : {}), finalized: 1 }).where(eq(jobs.id, job.id)).run();
    job.finalized = 1;
    return job;
  } finally {
    finalizing.delete(job.id);
  }
}

const REPLAY_AFTER_MS = 2 * 60_000;

/** Re-runs the hooks of jobs whose finish was cut off (web restart); called by the scheduler. */
export async function replayUnfinalized(now = Date.now()): Promise<number> {
  const open = getDb()
    .select()
    .from(jobs)
    // cancelled jobs never had hooks
    .where(and(inArray(jobs.status, ["done", "failed"]), eq(jobs.finalized, 0), lt(jobs.finishedAt, now - REPLAY_AFTER_MS)))
    .all();
  for (const j of open) await runHooks(j);
  return open.length;
}

const UNCLAIMED_MS = 5 * 60_000;

/** Alerts must not wait for a dead ops worker: queued ops jobs older than 5 min fail, their hook escalates. */
export async function failUnclaimedOps(now = Date.now()): Promise<number> {
  // a worker busy with a job (heartbeat as in health.ts) is alive; its queue waits
  const busy = getDb()
    .select({ id: jobs.id })
    .from(jobs)
    .where(and(eq(jobs.role, "ops"), eq(jobs.status, "running"), gte(jobs.heartbeatAt, now - HEARTBEAT_STALE_MS)))
    .get();
  if (busy) return 0;
  const stale = getDb()
    .update(jobs)
    .set({ status: "failed", outcome: "worker_lost", summary: "Ops-Worker nimmt nicht an", finishedAt: now, finalized: 0 })
    .where(and(eq(jobs.role, "ops"), eq(jobs.status, "queued"), lt(jobs.createdAt, now - UNCLAIMED_MS)))
    .returning()
    .all();
  for (const j of stale) await runHooks(j);
  return stale.length;
}

export async function reapStale(now = Date.now()): Promise<number> {
  const stale = getDb()
    .select()
    .from(jobs)
    .where(and(eq(jobs.status, "running"), lt(jobs.heartbeatAt, now - STALE_MS)))
    .all();
  for (const j of stale) await finish(j.id, { status: "failed", outcome: "worker_lost" }, now);
  return stale.length;
}

/** Long-poll: retry claimNext every `intervalMs` until `timeoutMs` has passed. */
export async function claimWithWait(
  role: Role,
  timeoutMs = 25_000,
  intervalMs = 1_000,
  signal?: AbortSignal,
): Promise<ClaimedJob | null> {
  const end = Date.now() + timeoutMs;
  for (;;) {
    if (signal?.aborted) return null;
    const job = claimNext(role);
    if (job || Date.now() + intervalMs > end) return job;
    await new Promise((r) => {
      const t = setTimeout(r, intervalMs);
      signal?.addEventListener("abort", () => { clearTimeout(t); r(null); }, { once: true });
    });
  }
}
