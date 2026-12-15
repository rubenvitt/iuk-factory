import { desc, eq } from "drizzle-orm";
import { getDb } from "./db";
import { alerts, incidents, requests } from "./db/schema";
import { cloneTokenFor, isInstalled } from "./github/app";
import { jobRepo } from "./github/publish";
import type { JobRow } from "./jobs";
import { roleOf } from "./jobs";
import { fillPrompt } from "./prompts";
import { getSetting } from "./settings";

export type RenderedJob = {
  id: string;
  kind: JobRow["kind"];
  payload: unknown;
  prompt: string;
  claude: { oauthToken: string; maxTurns: number; timeoutMin: number; settings: object };
  cloneToken?: string;
  repo?: string;
};

// The prompt is a single argv element (Linux caps one at 128 KiB); an alert storm must not overflow it.
const MAX_ALERTS = 20;
const MAX_ALERT_BODY = 2_000;

// `//` = absolute path; a single `/` would anchor at the directory of the --settings file.
const OPS_ALLOW = ["Bash(iuk-act *)", "Bash(factory-report *)", "Read(//runbooks/**)", "Grep", "Glob"];
// Read is allowed everywhere by default; /proc/1/environ would hand out the worker's env (the whole factory env file).
const OPS_DENY = ["Read(//proc/**)", "Read(//sys/**)"];
// dontAsk refuses everything not allowed; deny beats allow, the server-side path check is the real lock.
const DEV_ALLOW = ["Bash", "Edit", "Write", "Read", "Grep", "Glob", "WebFetch", "WebSearch"];

const berlin = (ms: number) => new Date(ms).toLocaleString("de-DE", { timeZone: "Europe/Berlin" });

function opsVars(job: JobRow): Record<string, string> {
  if (!job.incidentId) return {};
  const db = getDb();
  const inc = db.select().from(incidents).where(eq(incidents.id, job.incidentId)).get();
  const rows = db
    .select()
    .from(alerts)
    .where(eq(alerts.incidentId, job.incidentId))
    .orderBy(desc(alerts.receivedAt))
    .limit(MAX_ALERTS)
    .all()
    .reverse();
  return {
    incident: inc ? `${inc.title}\nQuelle: ${inc.source} · seit ${berlin(inc.createdAt)} · Vorfall ${inc.id}` : "",
    alerts: rows
      .map((a) => `[${berlin(a.receivedAt)}] ${a.source}${a.title ? `: ${a.title}` : ""}\n${a.body.slice(0, MAX_ALERT_BODY)}`)
      .join("\n\n"),
  };
}

/** Request title and text only: the requester's identity never reaches the agent. */
function featureVars(job: JobRow): Record<string, string> {
  if (!job.requestId) return {};
  const req = getDb().select().from(requests).where(eq(requests.id, job.requestId)).get();
  return req ? { request: `${req.title}\n\n${req.description}`, module: req.module ?? "" } : {};
}

function prVars(payload: Record<string, unknown>): Record<string, string> {
  if (payload.number === undefined) return {};
  return { pr: `#${payload.number} ${payload.title ?? ""}\n${payload.url ?? ""}\nHead: ${payload.headSha ?? ""}` };
}

function claudeSettings(role: "ops" | "dev"): object {
  if (role === "ops") return { permissions: { allow: OPS_ALLOW, deny: OPS_DENY } };
  const globs = getSetting("protected_paths").split("\n").map((l) => l.trim()).filter(Boolean);
  return { permissions: { allow: DEV_ALLOW, deny: [...globs.map((g) => `Edit(${g})`), ...globs.map((g) => `Write(${g})`)] } };
}

export async function renderJob(job: JobRow): Promise<RenderedJob> {
  const role = roleOf(job.kind);
  const payload = JSON.parse(job.payload) as Record<string, unknown>;
  const target: Pick<RenderedJob, "repo" | "cloneToken"> = {};
  if (role === "dev") {
    target.repo = jobRepo(job);
    // public repos clone anonymously; the private server repo gets a read-only token for this repo only
    if (target.repo === getSetting("server_repo") && isInstalled()) target.cloneToken = await cloneTokenFor(target.repo);
  }
  const vars =
    job.kind === "ops" ? opsVars(job)
    : job.kind === "feature" ? featureVars(job)
    : prVars(payload);
  return {
    id: job.id,
    kind: job.kind,
    payload,
    prompt: fillPrompt(getSetting(`prompt_${job.kind}`), { ...vars, repo: target.repo ?? "" }),
    claude: {
      oauthToken: getSetting("claude_oauth_token"),
      maxTurns: getSetting(`${role}_max_turns`),
      timeoutMin: getSetting(`${role}_timeout_min`),
      settings: claudeSettings(role),
    },
    ...target,
  };
}
