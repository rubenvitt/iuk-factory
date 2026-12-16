import { and, eq } from "drizzle-orm";
import { getDb, newId } from "./db";
import { jobs, requests, users } from "./db/schema";
import { enqueue, type JobRow } from "./jobs";
import { listModules } from "./modules";
import { globalLeft, quotaFor } from "./quota";
import { weekKey } from "./time";

export type RequestRow = typeof requests.$inferSelect;

export class QuotaError extends Error {}

export async function submitRequest(
  userId: string,
  input: { title: string; description: string; module: string },
  now = new Date(),
): Promise<RequestRow> {
  const user = getDb().select().from(users).where(eq(users.id, userId)).get();
  if (!user || user.blocked) throw new Error("Dein Zugang ist gesperrt.");
  const title = input.title.trim();
  const description = input.description.trim();
  if (title.length < 5 || title.length > 120) throw new Error("Der Titel muss 5 bis 120 Zeichen lang sein.");
  if (description.length < 20 || description.length > 4000)
    throw new Error("Die Beschreibung muss 20 bis 4000 Zeichen lang sein.");
  if (!(await listModules()).some((m) => m.key === input.module)) throw new Error("Unbekanntes Modul.");

  if (quotaFor(userId, now).left <= 0) throw new QuotaError("Dein Kontingent für diese Woche ist aufgebraucht.");
  if (globalLeft(now) <= 0) throw new QuotaError("Das Wochenkontingent aller Wünsche ist aufgebraucht.");

  // No await between the quota check and the insert, so concurrent submits cannot overshoot.
  return getDb().transaction((tx) => {
    const row = tx
      .insert(requests)
      .values({ id: newId(), userId, title, description, module: input.module, createdAt: now.getTime(), weekKey: weekKey(now) })
      .returning()
      .get();
    enqueue("feature", { requestId: row.id }, { requestId: row.id });
    return row;
  });
}

/** Once per request: a replayed finish hook keeps the first reason. */
export function refund(requestId: string, reason: string): void {
  getDb().update(requests).set({ refunded: 1, reason }).where(and(eq(requests.id, requestId), eq(requests.refunded, 0))).run();
}

/** Admin cancel: only while the job is still queued; refunds the quota. */
export function cancelRequest(requestId: string): void {
  getDb().transaction((tx) => {
    const job = tx
      .update(jobs)
      .set({ status: "cancelled", finishedAt: Date.now() })
      .where(and(eq(jobs.requestId, requestId), eq(jobs.kind, "feature"), eq(jobs.status, "queued")))
      .returning({ id: jobs.id })
      .get();
    if (!job) throw new Error("Der Wunsch wartet nicht mehr und kann nicht abgebrochen werden.");
    tx.update(requests).set({ status: "cancelled", refunded: 1, reason: "Vom Admin abgebrochen." }).where(eq(requests.id, requestId)).run();
  });
}

/** Finish hook for `feature` jobs (paused jobs never reach hooks, the request stays as is). */
export async function onFeatureFinished(job: JobRow): Promise<void> {
  if (!job.requestId) return;
  const set = (v: Partial<RequestRow>) => getDb().update(requests).set(v).where(eq(requests.id, job.requestId!)).run();
  if (job.status === "done" && job.outcome === "pr_opened") {
    const prUrl = (JSON.parse(job.result ?? "{}") as { prUrl?: string }).prUrl;
    set({ status: "pr_open", prUrl });
  } else if (job.status === "done" && (job.outcome === "unclear" || job.outcome === "infeasible")) {
    set({ status: "unclear" });
    refund(job.requestId, job.summary ?? "Der Wunsch war nicht eindeutig umsetzbar.");
  } else {
    set({ status: "failed" });
    const why =
      job.outcome === "rejected_paths" ? "Die Änderung betraf geschützte Bereiche und wurde verworfen."
      : job.outcome === "worker_lost" ? "Der Worker ist ausgefallen."
      : job.outcome === "publish_failed" ? "Veröffentlichung fehlgeschlagen."
      : job.summary ?? "Die Umsetzung ist fehlgeschlagen.";
    refund(job.requestId, why);
  }
}
