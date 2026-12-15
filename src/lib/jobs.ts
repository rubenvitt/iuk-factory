import { and, asc, eq, lt, lte, or, sql } from "drizzle-orm";
import { ensureHooksRegistered } from "./hooks";
import { getDb, newId } from "./db";
import { jobs, requests } from "./db/schema";

export type JobRow = typeof jobs.$inferSelect;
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

export function claimNext(role: Role, now = Date.now()): JobRow | null {
  return getDb().transaction((tx) => {
    if (role === "ops" && tx.select().from(jobs).where(and(eq(jobs.role, "ops"), eq(jobs.status, "running"))).get())
      return null;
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
    return tx
      .update(jobs)
      .set({ status: "running", startedAt: next.startedAt ?? now, heartbeatAt: now, resumeAt: null })
      .where(eq(jobs.id, next.id))
      .returning()
      .get();
  });
}

export function heartbeat(id: string, now = Date.now()): void {
  getDb().update(jobs).set({ heartbeatAt: now }).where(eq(jobs.id, id)).run();
}

export function pause(id: string, resumeAt: number): void {
  getDb().update(jobs).set({ status: "paused", resumeAt }).where(eq(jobs.id, id)).run();
}

const runningJob = (id: string) => and(eq(jobs.id, id), eq(jobs.status, "running"));

/** Only a running job can finish; returns null (no hooks) for any other state. */
export async function finish(id: string, input: FinishInput, now = Date.now()): Promise<JobRow | null> {
  if (input.status === "paused") {
    if (input.resumeAt === undefined) throw new Error("resumeAt fehlt");
    // a limit that never lifts (or a misdetection) must not park the job forever
    if ((getJob(id)?.pauseCount ?? 0) >= MAX_PAUSES) return finish(id, { status: "failed", summary: "Limit-Pause zu oft" }, now);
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
  const job = getDb().update(jobs).set(set).where(runningJob(id)).returning().get();
  if (!job) return null;

  ensureHooksRegistered();
  const before = { outcome: job.outcome, summary: job.summary, result: job.result };
  for (const hook of hooks.get(job.kind) ?? []) {
    try {
      await hook(job);
    } catch (err) {
      console.error(`Finish-Hook für Job ${id} fehlgeschlagen`, err);
    }
  }
  // hooks may rewrite outcome, summary and result for later hooks; persist what they changed
  const after = { outcome: job.outcome, summary: job.summary, result: job.result };
  if (Object.entries(after).some(([k, v]) => v !== before[k as keyof typeof before]))
    getDb().update(jobs).set(after).where(eq(jobs.id, id)).run();
  return job;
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
): Promise<JobRow | null> {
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
