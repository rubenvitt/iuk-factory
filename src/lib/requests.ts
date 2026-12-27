import { and, asc, count, eq, inArray, isNotNull, lt, sql } from "drizzle-orm";
import { getDb, newId } from "./db";
import { jobs, requestMessages, requests, users } from "./db/schema";
import { gh } from "./github/app";
import { enqueue, type JobRow } from "./jobs";
import { listModules } from "./modules";
import { globalLeft, quotaFor } from "./quota";
import { getSetting } from "./settings";
import { weekKey } from "./time";
import { notifyRequester } from "./user-notify";

export type RequestRow = typeof requests.$inferSelect;
export type RequestMessage = typeof requestMessages.$inferSelect;

const MAX_QUESTION = 2_000;
const DAY_MS = 86_400_000;
/** States the requester may close; pr_open and running work are left to the PR and the admin. */
export const CLOSABLE = ["question", "merged", "declined", "unclear", "failed"] as const;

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

export function messagesOf(requestId: string): RequestMessage[] {
  // rowid = insert order: ids from the same millisecond would sort randomly
  return getDb()
    .select()
    .from(requestMessages)
    .where(eq(requestMessages.requestId, requestId))
    .orderBy(asc(requestMessages.createdAt), sql`rowid`)
    .all();
}

export function questionsAsked(requestId: string): number {
  return getDb()
    .select({ n: count() })
    .from(requestMessages)
    .where(and(eq(requestMessages.requestId, requestId), eq(requestMessages.author, "agent")))
    .get()!.n;
}

export const questionsLeft = (requestId: string) => Math.max(0, getSetting("request_max_questions") - questionsAsked(requestId));

function ownRequest(userId: string, requestId: string): RequestRow {
  const req = getDb().select().from(requests).where(eq(requests.id, requestId)).get();
  // someone else's request reads like a missing one
  if (!req || req.userId !== userId) throw new Error("Wunsch nicht gefunden.");
  return req;
}

/** The requester answers the agent's question; the wish goes back into the queue without a second quota. */
export function answerRequest(userId: string, requestId: string, text: string, now = Date.now()): void {
  const body = text.trim();
  if (body.length < 2 || body.length > 4000) throw new Error("Die Antwort muss 2 bis 4000 Zeichen lang sein.");
  getDb().transaction((tx) => {
    const req = ownRequest(userId, requestId);
    if (req.status !== "question") throw new Error("Zu diesem Wunsch ist keine Rückfrage offen.");
    tx.insert(requestMessages).values({ id: newId(now), requestId, author: "user", body, createdAt: now }).run();
    tx.update(requests).set({ status: "queued", updatedAt: now }).where(eq(requests.id, requestId)).run();
    enqueue("feature", { requestId }, { requestId });
  });
}

/** The requester closes their wish; an unanswered question gives the quota back (nothing was delivered). */
export function closeRequest(userId: string, requestId: string, now = Date.now()): void {
  const req = ownRequest(userId, requestId);
  if (!(CLOSABLE as readonly string[]).includes(req.status)) throw new Error("Dieser Wunsch lässt sich gerade nicht abschließen.");
  getDb().update(requests).set({ status: "closed", closedAt: now, updatedAt: now }).where(eq(requests.id, requestId)).run();
  if (req.status === "question") refund(requestId, "Rückfrage nicht beantwortet, Wunsch abgeschlossen.");
}

/** Scheduler step: questions and merged wishes without reaction for `request_close_days` close themselves. */
export async function autoCloseRequests(now = Date.now()): Promise<number> {
  const cutoff = now - getSetting("request_close_days") * DAY_MS;
  const stale = getDb()
    .select({ id: requests.id, status: requests.status })
    .from(requests)
    .where(and(inArray(requests.status, ["question", "merged"]), lt(sql`coalesce(${requests.updatedAt}, ${requests.createdAt})`, cutoff)))
    .all();
  let closed = 0;
  for (const r of stale) {
    // guarded by the old status: an answer that came in meanwhile wins
    const row = getDb()
      .update(requests)
      .set({ status: "closed", closedAt: now })
      .where(and(eq(requests.id, r.id), eq(requests.status, r.status)))
      .returning({ id: requests.id })
      .get();
    if (!row) continue;
    closed++;
    if (r.status === "question") {
      refund(r.id, "Rückfrage nicht beantwortet, Wunsch geschlossen.");
      await notifyRequester(r.id, "Die Rückfrage blieb offen, der Wunsch ist jetzt geschlossen. Du kannst ihn neu einreichen.");
    }
  }
  return closed;
}

/** Called when the factory merged the PR itself, so the requester hears it without waiting for the PR poll. */
export async function markRequestMerged(requestId: string, now = Date.now()): Promise<void> {
  const row = getDb()
    .update(requests)
    .set({ status: "merged", updatedAt: now })
    .where(and(eq(requests.id, requestId), eq(requests.status, "pr_open")))
    .returning({ id: requests.id })
    .get();
  if (row) await notifyRequester(requestId, "Dein Wunsch ist umgesetzt und kommt mit dem nächsten Update der Suite.");
}

type GhPrState = { state: string; merged: boolean };

/** Scheduler step: follows wish PRs that a human merged or closed. */
export async function syncRequestPrs(now = Date.now()): Promise<void> {
  const open = getDb().select().from(requests).where(and(eq(requests.status, "pr_open"), isNotNull(requests.prUrl))).all();
  for (const req of open) {
    const m = /github\.com\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)/.exec(req.prUrl ?? "");
    if (!m) continue;
    try {
      const pr = await gh<GhPrState>(`/repos/${m[1]}/pulls/${m[2]}`);
      if (pr.merged) await markRequestMerged(req.id, now);
      else if (pr.state === "closed") {
        getDb().update(requests).set({ status: "declined", updatedAt: now }).where(and(eq(requests.id, req.id), eq(requests.status, "pr_open"))).run();
        await notifyRequester(req.id, "Die Umsetzung wurde nicht übernommen. Du kannst den Wunsch abschließen oder anders formuliert neu einreichen.");
      }
    } catch (e) {
      console.error(`PR-Stand von Wunsch ${req.id} nicht abrufbar`, (e as Error).message);
    }
  }
}

/** Finish hook for `feature` jobs (paused jobs never reach hooks, the request stays as is). */
export async function onFeatureFinished(job: JobRow): Promise<void> {
  if (!job.requestId) return;
  const requestId = job.requestId;
  const before = getDb().select({ status: requests.status }).from(requests).where(eq(requests.id, requestId)).get()?.status;
  const set = (v: Partial<RequestRow>) => getDb().update(requests).set(v).where(eq(requests.id, requestId)).run();
  // a replayed hook finds its own message and must not ask (or push) twice
  const asked = getDb().select({ id: requestMessages.id }).from(requestMessages).where(eq(requestMessages.jobId, job.id)).get();
  if (job.status === "done" && job.outcome === "question" && (asked || questionsAsked(requestId) < getSetting("request_max_questions"))) {
    const question = (job.summary ?? "").trim().slice(0, MAX_QUESTION);
    if (!asked && question) {
      const now = Date.now();
      getDb().insert(requestMessages).values({ id: newId(now), requestId, author: "agent", body: question, jobId: job.id, createdAt: now }).run();
      set({ status: "question", updatedAt: now });
      await notifyRequester(requestId, `Rückfrage: ${question.slice(0, 300)}`);
      return;
    }
    if (asked) return;
  }
  if (job.status === "done" && job.outcome === "pr_opened") {
    const prUrl = (JSON.parse(job.result ?? "{}") as { prUrl?: string }).prUrl;
    set({ status: "pr_open", prUrl, updatedAt: Date.now() });
    if (before !== "pr_open") await notifyRequester(requestId, "Die Umsetzung ist fertig und wird jetzt geprüft.");
  } else if (job.status === "done" && (job.outcome === "unclear" || job.outcome === "infeasible" || job.outcome === "question")) {
    set({ status: "unclear" });
    refund(requestId, job.summary ?? "Der Wunsch war nicht eindeutig umsetzbar.");
    if (before !== "unclear") await notifyRequester(requestId, "Der Wunsch lässt sich so nicht umsetzen. Die Begründung steht unter „Meine Wünsche“.");
  } else {
    set({ status: "failed" });
    const why =
      job.outcome === "rejected_paths" ? "Die Änderung betraf geschützte Bereiche und wurde verworfen."
      : job.outcome === "worker_lost" ? "Der Worker ist ausgefallen."
      : job.outcome === "publish_failed" ? "Veröffentlichung fehlgeschlagen."
      : job.summary ?? "Die Umsetzung ist fehlgeschlagen.";
    refund(requestId, why);
    if (before !== "failed") await notifyRequester(requestId, "Die Umsetzung ist fehlgeschlagen, dein Kontingent ist erstattet.");
  }
}
