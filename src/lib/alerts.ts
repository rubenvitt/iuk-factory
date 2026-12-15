import { createHash, timingSafeEqual } from "node:crypto";
import { and, desc, eq, gt, gte, inArray, max } from "drizzle-orm";
import { getDb, newId } from "./db";
import { alerts, incidents, jobs } from "./db/schema";
import { enqueue, type JobRow } from "./jobs";
import { sendNtfy } from "./ntfy";
import { getSetting, isSet } from "./settings";

type Incident = typeof incidents.$inferSelect;
export type AlertInput = { source: string; title?: string; body: string };
export type IngestResult = { incidentId: string | null; jobId: string | null; escalatedDirectly: boolean };

const DAY_MS = 24 * 3_600_000;
const HOUR_MS = 3_600_000;

const firstLine = (text: string) => text.split("\n").find((l) => l.trim())?.trim() ?? "";

/** Lowercase, without timestamps, ids, numbers and emoji: what stays the same between repeats. */
function normalize(line: string): string {
  return line
    .toLowerCase()
    .replace(/\d{4}-\d{2}-\d{2}[t ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?(z|[+-]\d{2}:?\d{2})?/g, "")
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/g, "")
    .replace(/\b[0-9a-f]{8,}\b/g, "")
    .replace(/\d+/g, "")
    .replace(/\p{Extended_Pictographic}|[\u200d\ufe0f]/gu, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function fingerprint(source: string, text: string): string {
  return createHash("sha1").update(`${source.toLowerCase()}\n${normalize(firstLine(text))}`).digest("hex");
}

// whole phrases only: "unresolved" or "Unrecovered" must not count
const word = (alternatives: string) => new RegExp(`(?<![\\p{L}\\p{N}])(?:${alternatives})(?![\\p{L}\\p{N}])`, "giu");
const RECOVERY = "wieder gesund|wieder erreichbar|wieder ok|ok again|resolved|recovered";
const STATUS = `${RECOVERY}|nicht gesund|nicht erreichbar|gestört|fehlgeschlagen|failed|failure|down|offline|error|fehler|warnung|warning|critical|kritisch`;

/** A recovery says so at the start: a leading ✅ or a recovery phrase in the title or the first non-empty line. */
export function isRecovery(input: Pick<AlertInput, "title" | "body">): boolean {
  return [input.title ?? "", firstLine(input.body)].some((l) => /^\s*✅/.test(l) || word(RECOVERY).test(l));
}

/** What a headline is about: without emoji, numbers, parentheses and status words ("IUK-Suite gestört" → "iuk suite"). */
function subject(headline: string): string {
  return normalize(headline)
    .replace(/\([^)]*\)/g, " ")
    .replace(word(STATUS), " ")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

/** The line an incident is named after (and fingerprinted by). */
const headline = (input: AlertInput) => input.title?.trim() || firstLine(input.body);

/** Notifies a human; on send failure the incident becomes `escalation_failed` (see retryFailedEscalations) and the error is rethrown. */
export async function escalate(incident: Incident, summary: string, now = Date.now(), attempts = 3): Promise<void> {
  const set = (status: Incident["status"]) =>
    getDb().update(incidents).set({ status, updatedAt: now }).where(eq(incidents.id, incident.id)).run();
  try {
    await sendNtfy(
      {
        title: `iuk-server: ${incident.title}`,
        body: summary,
        click: `https://factory.iuk-ue.de/admin/vorfaelle/${incident.id}`,
        priority: 4,
      },
      undefined,
      attempts,
    );
  } catch (err) {
    set("escalation_failed");
    throw err;
  }
  set("escalated");
}

/** Re-sends escalations that could not be delivered; meant to be called every minute by the scheduler. */
export async function retryFailedEscalations(now = Date.now()): Promise<void> {
  const failed = getDb().select().from(incidents).where(eq(incidents.status, "escalation_failed")).all();
  for (const incident of failed) {
    const last = getDb().select({ summary: jobs.summary }).from(jobs).where(eq(jobs.incidentId, incident.id)).orderBy(desc(jobs.createdAt)).get();
    await escalate(incident, last?.summary ?? "Eskalation (erneut gesendet)", now, 1).catch(() => {});
  }
}

const hasActiveJob = (incidentId: string) =>
  !!getDb()
    .select({ id: jobs.id })
    .from(jobs)
    .where(and(eq(jobs.incidentId, incidentId), inArray(jobs.status, ["queued", "running"])))
    .get();

/** No token, or a dev job waits for a subscription limit that has not lifted yet. */
function subscriptionPaused(now: number): boolean {
  if (!isSet("claude_oauth_token").set) return true;
  return !!getDb()
    .select({ id: jobs.id })
    .from(jobs)
    .where(and(eq(jobs.role, "dev"), eq(jobs.status, "paused"), gt(jobs.resumeAt, now)))
    .get();
}

/** Resolves the newest open incident of the same source and subject; without one the recovery gets its own resolved incident. */
function resolveRecovery(input: AlertInput, now: number): IngestResult {
  const db = getDb();
  const wanted = subject(headline(input));
  const match = wanted
    ? db
        .select({ id: incidents.id, title: incidents.title, last: max(alerts.receivedAt) })
        .from(incidents)
        .innerJoin(alerts, eq(alerts.incidentId, incidents.id))
        .where(and(eq(incidents.source, input.source), inArray(incidents.status, ["open", "escalated", "escalation_failed"])))
        .groupBy(incidents.id)
        .all()
        .filter((r) => r.last !== null && r.last > now - DAY_MS && subject(r.title) === wanted)
        .sort((a, b) => (b.last ?? 0) - (a.last ?? 0))[0]
    : undefined;
  let id = match?.id;
  if (id) db.update(incidents).set({ status: "resolved", updatedAt: now }).where(eq(incidents.id, id)).run();
  else id = createIncident(input, now, "resolved").id;
  storeAlert(id, input, now);
  return { incidentId: id, jobId: null, escalatedDirectly: false };
}

function createIncident(input: AlertInput, now: number, status: Incident["status"] = "open"): Incident {
  return getDb()
    .insert(incidents)
    .values({
      id: newId(),
      fingerprint: fingerprint(input.source, `${input.title ?? ""}\n${input.body}`),
      source: input.source,
      title: (headline(input) || input.source).slice(0, 120),
      status,
      createdAt: now,
      updatedAt: now,
    })
    .returning()
    .get();
}

function storeAlert(incidentId: string, input: AlertInput, now: number): void {
  getDb()
    .insert(alerts)
    .values({ id: newId(), incidentId, source: input.source, title: input.title ?? "", body: input.body, receivedAt: now })
    .run();
}

/** `senderFallsBack`: the sender (ntfy-send) pushes to ntfy itself when the route fails, so a failed direct escalation is not retried. */
export async function ingestAlert(input: AlertInput, now = Date.now(), opts: { senderFallsBack?: boolean } = {}): Promise<IngestResult> {
  if (isRecovery(input)) return resolveRecovery(input, now);
  const text = `${input.title ?? ""}\n${input.body}`;

  const db = getDb();
  const fp = fingerprint(input.source, text);
  // escalated incidents count too, otherwise a storm re-escalates every minute
  const existing = db
    .select()
    .from(incidents)
    .where(and(eq(incidents.fingerprint, fp), inArray(incidents.status, ["open", "escalated", "escalation_failed"])))
    .orderBy(desc(incidents.createdAt))
    .get();

  if (existing && (hasActiveJob(existing.id) || (existing.lastJobAt ?? existing.updatedAt) > now - getSetting("incident_window_min") * 60_000)) {
    storeAlert(existing.id, input, now);
    return { incidentId: existing.id, jobId: null, escalatedDirectly: false };
  }

  const incident = existing
    ? db.update(incidents).set({ status: "open", updatedAt: now }).where(eq(incidents.id, existing.id)).returning().get()
    : createIncident(input, now);
  storeAlert(incident.id, input, now);

  const recentOps = db.select({ id: jobs.id }).from(jobs).where(and(eq(jobs.kind, "ops"), gte(jobs.createdAt, now - HOUR_MS))).all().length;
  if (recentOps >= getSetting("ops_max_per_hour") || subscriptionPaused(now)) {
    try {
      await escalate(incident, "Limit erreicht, nicht automatisch bearbeitet", now, 1);
    } catch (err) {
      // the route answers 502 and ntfy-send pushes the alert itself: the scheduler must not send it a second time
      if (opts.senderFallsBack) {
        const note = "Eskalation an ntfy fehlgeschlagen; ntfy-send stellt die Meldung direkt zu";
        db.update(incidents).set({ status: "escalated", note, updatedAt: now }).where(eq(incidents.id, incident.id)).run();
      }
      throw err;
    }
    return { incidentId: incident.id, jobId: null, escalatedDirectly: true };
  }
  const job = enqueue("ops", { incidentId: incident.id }, { incidentId: incident.id });
  db.update(incidents).set({ lastJobAt: now }).where(eq(incidents.id, incident.id)).run();
  return { incidentId: incident.id, jobId: job.id, escalatedDirectly: false };
}

/** Finish hook for ops jobs. */
export async function onOpsFinished(job: JobRow): Promise<void> {
  if (!job.incidentId) return;
  const db = getDb();
  const incident = db.select().from(incidents).where(eq(incidents.id, job.incidentId)).get();
  if (!incident) return;
  if (job.outcome === "resolved" || job.outcome === "no_action") {
    const status = job.outcome === "resolved" ? "resolved" : "closed";
    db.update(incidents).set({ status, updatedAt: Date.now() }).where(eq(incidents.id, incident.id)).run();
    return;
  }
  // a replayed hook (web restart) must not notify twice
  if (incident.status === "escalated") return;
  await escalate(incident, job.summary ?? `Agent ohne Ergebnis: ${job.outcome ?? "keins"}`);
}

/** Timing-safe check of the shared intake token. */
export function validIntakeToken(candidate: string): boolean {
  const token = process.env.FACTORY_INTAKE_TOKEN;
  if (!token) return false;
  const a = Buffer.from(candidate);
  const b = Buffer.from(token);
  return a.length === b.length && timingSafeEqual(a, b);
}
