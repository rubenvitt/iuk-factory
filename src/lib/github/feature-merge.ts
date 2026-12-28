import { and, eq, like } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { jobs } from "@/lib/db/schema";
import { enqueue, type JobRow } from "@/lib/jobs";
import { sendNtfy } from "@/lib/ntfy";
import { markRequestMerged } from "@/lib/requests";
import { getSetting } from "@/lib/settings";
import { gh } from "./app";
import { redact, violations } from "./publish";

type Pr = {
  state: string;
  merged: boolean;
  title: string;
  html_url: string;
  additions: number;
  deletions: number;
  changed_files: number;
  user: { login: string };
  head: { sha: string; ref: string };
};
type CheckRun = { name: string; status: string; conclusion: string | null };
type Payload = { repo: string; number: number; url: string; headSha: string; title?: string };
type Result = Record<string, unknown> & { details?: { verdict?: unknown }; merge?: "pending" | "merged" | "held" };

const MAX_FILES = 100;
// CI that never reports (or a merge GitHub keeps refusing) goes to a human after this long
const MERGE_GIVE_UP_MS = 6 * 3_600_000;
const OK_CONCLUSIONS = ["success", "neutral", "skipped"];
// New server surface or reach outside the app: never without a human, whatever the paths and the verdict say.
// shortcut: a token denylist, not a parse; the review agent and the path rules are the other layers.
const RISKY_CODE =
  /["']use server["']|process\.env|globalThis|child_process|worker_threads|["'](node:)?(fs|os|net|http|https|vm|dns|tls)["']|\brequire\(|\bimport\(|\bfetch\(|XMLHttpRequest|WebSocket|sendBeacon|\beval\(|new Function\(|dangerouslySetInnerHTML|\bsql`|\.run\(|\.exec\(|\.prepare\(/;
const RISKY_TEST = new RegExp(RISKY_CODE.source.replace("|\\bsql`|\\.run\\(|\\.exec\\(|\\.prepare\\(", ""));

const payloadOf = (job: JobRow) => JSON.parse(job.payload) as Payload;
const resultOf = (job: JobRow) => JSON.parse(job.result ?? "{}") as Result;
const globs = (v: string) => v.split("\n").map((l) => l.trim()).filter(Boolean);

/** Finish hook for `feature`: a freshly opened wish PR gets its own review job (once, hooks replay). */
export async function enqueueFeatureReview(job: JobRow): Promise<void> {
  if (job.status !== "done" || job.outcome !== "pr_opened" || !job.requestId) return;
  const r = JSON.parse(job.result ?? "{}") as { prUrl?: string; number?: number; headSha?: string; details?: { prTitle?: string } };
  if (!r.number || !r.headSha || !r.prUrl) return;
  const exists = getDb()
    .select({ id: jobs.id })
    .from(jobs)
    .where(and(eq(jobs.kind, "feature_review"), eq(jobs.requestId, job.requestId)))
    .get();
  if (exists) return;
  const payload: Payload = { repo: getSetting("suite_repo"), number: r.number, url: r.prUrl, headSha: r.headSha, title: r.details?.prTitle };
  enqueue("feature_review", payload, { requestId: job.requestId });
}

export type GateInput = {
  verdict: unknown;
  mode: string;
  maxLines: number;
  reviewGlobs: string[];
  appLogin: string;
  headSha: string;
  pr: Pr;
  /** GitHub's file list; `patch` is missing for binaries and very large diffs. */
  files: PrFile[];
};

type PrFile = { filename: string; previous_filename?: string; patch?: string; status?: string; server?: boolean };

const SERVER_FILE = /^\s*["']use server["']|["']server-only["']/m;
const TEST_FILE = /(\.(test|spec)\.[cm]?[jt]sx?$|^e2e\/)/;
// any quoted module specifier naming a test module: import/export ... from, side-effect import, import()
const TEST_IMPORT = /["'][^"']*\.(test|spec)\b[^"']*["']/;
const CODE_FILE = /\.(ts|tsx|js|jsx|mjs|cjs)$/;

// Additive column changes may merge without a human (decision Ruben 2026-12-28): a new migration with nothing but
// `ALTER TABLE … ADD …` and the rebuild of the table's audit update trigger in the fixed suite shape, plus drizzle's
// meta files and a schema.ts that only gains lines. Any other statement, a dropped line or a new table holds.
const MIGRATION_SQL = /(^|\/)_db\/migrations\/[^/]+\.sql$/i;
const MIGRATION_META = /(^|\/)_db\/migrations\/meta\/[^/]+\.json$/i;
const DB_SCHEMA = /(^|\/)_db\/schema\.ts$/i;
const ID = String.raw`[a-z_][a-z0-9_]*`;
const QID = String.raw`[\`"]?(${ID})[\`"]?`;
const ADD_COLUMN = new RegExp(String.raw`^ALTER TABLE ${QID} ADD (COLUMN )?[\`"]?${ID}[\`"]?( [A-Za-z0-9_ '().,-]*)?$`, "i");
const DROP_AUDIT = new RegExp(String.raw`^DROP TRIGGER (IF EXISTS )?audit_(${ID})_update$`, "i");
const COL_CHANGED = String.raw`OLD\."${ID}" IS NOT NEW\."${ID}"`;
const CREATE_AUDIT = new RegExp(
  String.raw`^CREATE TRIGGER audit_(${ID})_update AFTER UPDATE ON "(${ID})" WHEN ${COL_CHANGED}( OR ${COL_CHANGED})* BEGIN ` +
    String.raw`INSERT INTO audit_outbox \(id, occurred_at, module, action, object_type, object_ref, actor, result, origin, correlation_id\) ` +
    String.raw`VALUES \(suite_audit_id\(\), suite_audit_now\(\), '${ID}', 'update', '(${ID})', suite_audit_reference\(NEW\.id\), suite_audit_actor\(\), 'success', 'database', suite_audit_correlation\(\)\) END$`,
  "i",
);

const added = (patch: string) => patch.split("\n").filter((l) => l.startsWith("+")).map((l) => l.slice(1));
const removed = (patch: string) => patch.split("\n").some((l) => l.startsWith("-"));

/** True for a new migration that only adds columns (and rebuilds audit update triggers of those tables). */
export function additiveMigration(f: PrFile): boolean {
  if (!MIGRATION_SQL.test(f.filename) || f.status !== "added" || f.patch === undefined || removed(f.patch)) return false;
  const sql = added(f.patch)
    .filter((l) => !l.trim().startsWith("--"))
    .join(" ")
    .replace(/\s+/g, " ");
  // the trigger body has its own `;` before END
  const statements = sql.replace(/; END;/gi, " END;").split(";").map((t) => t.trim()).filter(Boolean);
  const tables = new Set<string>();
  const ok = statements.every((t) => {
    const add = ADD_COLUMN.exec(t);
    if (add) return tables.add(add[1].toLowerCase()), true;
    return DROP_AUDIT.test(t) || CREATE_AUDIT.test(t);
  });
  if (!ok || !tables.size) return false;
  // triggers only for tables that gained a column, and with matching names
  return statements.every((t) => {
    const drop = DROP_AUDIT.exec(t);
    if (drop) return tables.has(drop[2].toLowerCase());
    const create = CREATE_AUDIT.exec(t);
    if (!create) return true;
    const names = [create[1], create[2], create[4]].map((n) => n.toLowerCase());
    return names.every((n) => n === names[0]) && tables.has(names[0]);
  });
}

/** Review-path hits that an additive column change explains; everything else still goes to a human. */
function additiveExempt(files: PrFile[]): Set<string> {
  const migrations = files.filter((f) => MIGRATION_SQL.test(f.filename));
  if (!migrations.length || !migrations.every(additiveMigration)) return new Set();
  const ok = files.filter(
    (f) =>
      !f.previous_filename &&
      (MIGRATION_SQL.test(f.filename) ||
        MIGRATION_META.test(f.filename) ||
        (DB_SCHEMA.test(f.filename) && f.patch !== undefined && !removed(f.patch) && !/Table\(/.test(added(f.patch).join("\n")))),
  );
  return new Set(ok.map((f) => f.filename));
}

/** Hard gates on top of the review agent's verdict; returns why a human must look, or null to merge. */
export function featureGate(g: GateInput): string | null {
  if (g.mode !== "on") return "Auto-Merge für Wunsch-PRs ist aus.";
  if (g.verdict !== "merge") return "Der Prüf-Agent empfiehlt eine Durchsicht.";
  if (g.pr.state !== "open" || g.pr.merged) return "PR ist nicht mehr offen.";
  if (g.pr.user.login !== g.appLogin || !g.pr.head.ref.startsWith("factory/")) return "PR stammt nicht von der Factory.";
  if (g.pr.head.sha !== g.headSha) return "PR hat seit der Prüfung neue Commits.";
  const lines = g.pr.additions + g.pr.deletions;
  if (lines > g.maxLines) return `Zu groß für Auto-Merge (${lines} Zeilen, erlaubt ${g.maxLines}).`;
  if (g.pr.changed_files > MAX_FILES || g.files.length !== g.pr.changed_files) return "Zu viele Dateien für Auto-Merge.";
  // a rename out of a reviewed area counts like a change there
  const exempt = additiveExempt(g.files);
  const hit = violations(g.files.flatMap((f) => [f.filename, f.previous_filename ?? []].flat()), g.reviewGlobs).filter((h) => !exempt.has(h));
  if (hit.length) return `Betrifft Bereiche, die du selbst prüfst: ${hit.slice(0, 5).join(", ")}${hit.length > 5 ? " …" : ""}`;
  const server = g.files.find((f) => f.server);
  if (server) return `Ändert Server-Code (${server.filename}).`;
  const noDiff = g.files.find((f) => f.patch === undefined);
  if (noDiff) return `Diff nicht lesbar (${noDiff.filename}).`;
  const risky = g.files.find((f) => {
    const added = f.patch!.split("\n").filter((l) => l.startsWith("+")).map((l) => l.slice(1));
    // tests may set up a DB; everything else stays off limits there too
    const re = TEST_FILE.test(f.filename) ? RISKY_TEST : RISKY_CODE;
    // app code must not pull in a test module (and with it, its exemption)
    if (!TEST_FILE.test(f.filename) && (added.some((l) => TEST_IMPORT.test(l)) || TEST_IMPORT.test(added.join(" ")))) return true;
    // joined too, so `process\n  .env` split over lines is caught
    return added.some((l) => re.test(l)) || re.test(added.map((l) => l.trim()).join(""));
  });
  if (risky) return `Neuer Server- oder Systemzugriff in ${risky.filename}.`;
  return null;
}

/** The person who decides on held PRs: the setting, else the repo owner (a user account in our setup). */
function reviewerOf(repo: string): string {
  return getSetting("feature_reviewer").trim() || repo.split("/")[0];
}

/**
 * Hand the PR to the admin on GitHub: assignee plus review request, so GitHub's own notification tells them (no
 * extra channel, no cost). Best effort: GitHub refuses a review request to the PR's author, and a failure is logged.
 */
async function handToReviewer(p: Payload, why: string): Promise<void> {
  const login = reviewerOf(p.repo);
  const calls: [string, string, unknown][] = [
    ["Zuweisung", `/repos/${p.repo}/issues/${p.number}/assignees`, { assignees: [login] }],
    ["Review-Anfrage", `/repos/${p.repo}/pulls/${p.number}/requested_reviewers`, { reviewers: [login] }],
    ["Kommentar", `/repos/${p.repo}/issues/${p.number}/comments`, { body: `Kein Auto-Merge: ${why}` }],
  ];
  for (const [what, path, body] of calls) {
    await gh(path, { method: "POST", body: JSON.stringify(body) }).catch((e) =>
      console.error(`${what} für Wunsch-PR #${p.number} fehlgeschlagen: ${redact((e as Error).message)}`),
    );
  }
}

/** Tell the admin on GitHub and per ntfy; failures are logged, the decision stays recorded on the job. */
async function notify(p: Payload, why: string): Promise<void> {
  await handToReviewer(p, why);
  await sendNtfy({ title: `Wunsch-PR #${p.number} prüfen`, body: `${p.title ?? "Wunsch-PR"}\n${why}`, click: p.url }).catch((e) =>
    console.error(`ntfy für Wunsch-PR #${p.number} fehlgeschlagen`, e),
  );
}

/** The gates against GitHub's current PR and the current settings; throws on GitHub errors. */
async function gateNow(p: Payload, verdict: unknown): Promise<string | null> {
  const pr = await gh<Pr>(`/repos/${p.repo}/pulls/${p.number}`);
  const files = await gh<PrFile[]>(`/repos/${p.repo}/pulls/${p.number}/files?per_page=${MAX_FILES}`);
  // server actions live in files of any name; the whole file at the reviewed head tells, not the diff
  for (const f of files) {
    if (f.status === "removed" || !CODE_FILE.test(f.filename)) continue;
    const { content } = await gh<{ content: string }>(
      `/repos/${p.repo}/contents/${f.filename.split("/").map(encodeURIComponent).join("/")}?ref=${p.headSha}`,
      {},
      { contents: "read" },
    );
    f.server = SERVER_FILE.test(Buffer.from(content, "base64").toString("utf8"));
  }
  return featureGate({
    verdict,
    mode: getSetting("feature_automerge"),
    maxLines: getSetting("feature_automerge_max_lines"),
    reviewGlobs: globs(getSetting("feature_review_paths")),
    appLogin: `${getSetting("github_app_slug")}[bot]`,
    headSha: p.headSha,
    pr,
    files,
  });
}

/** Finish hook for `feature_review`: either queues the merge (the scheduler waits for CI) or asks the admin. */
export async function onFeatureReviewFinished(job: JobRow): Promise<void> {
  if (job.status !== "done" && job.status !== "failed") return;
  const result = resultOf(job);
  if (result.merge) return; // replay
  const p = payloadOf(job);
  let why: string | null;
  if (job.status === "failed" || job.outcome !== "review") why = "Die automatische Prüfung ist fehlgeschlagen.";
  else {
    try {
      why = await gateNow(p, result.details?.verdict);
    } catch (e) {
      console.error(`Wunsch-Prüfung ${job.id}: GitHub-Fehler ${redact((e as Error).message)}`);
      why = "GitHub war nicht erreichbar.";
    }
  }
  const note = why ? `Kein Auto-Merge: ${why}` : "Auto-Merge nach grüner CI.";
  job.result = JSON.stringify({ ...result, merge: why ? "held" : "pending" });
  job.summary = job.summary ? `${job.summary} ${note}` : note;
  if (why) await notify(p, why);
}

function settle(job: JobRow, merge: "merged" | "held", note: string): void {
  const summary = job.summary ? `${job.summary} ${note}` : note;
  getDb().update(jobs).set({ result: JSON.stringify({ ...resultOf(job), merge }), summary }).where(eq(jobs.id, job.id)).run();
}

/**
 * Scheduler step: merges reviewed wish PRs once every check run on the reviewed head is green. The App bypasses
 * only the review rule; the ruleset with the required checks still binds it, so GitHub refuses a merge on red CI.
 */
export async function mergeReadyFeatures(now = Date.now()): Promise<void> {
  const pending = getDb()
    .select()
    .from(jobs)
    .where(and(eq(jobs.kind, "feature_review"), eq(jobs.status, "done"), like(jobs.result, '%"merge":"pending"%')))
    .all();
  for (const job of pending) {
    const p = payloadOf(job);
    try {
      const pr = await gh<Pr>(`/repos/${p.repo}/pulls/${p.number}`);
      if (pr.merged) {
        settle(job, "merged", "Gemergt.");
        if (job.requestId) await markRequestMerged(job.requestId, now);
        continue;
      }
      if (pr.state !== "open" || pr.head.sha !== p.headSha) {
        const why = pr.state !== "open" ? "PR wurde geschlossen." : "PR hat seit der Prüfung neue Commits.";
        settle(job, "held", `Kein Auto-Merge: ${why}`);
        await notify(p, why);
        continue;
      }
      const { check_runs: runs } = await gh<{ check_runs: CheckRun[] }>(
        `/repos/${p.repo}/commits/${p.headSha}/check-runs?per_page=100`,
        {},
        { checks: "read" },
      );
      const failed = runs.filter((r) => r.status === "completed" && !OK_CONCLUSIONS.includes(r.conclusion ?? ""));
      if (failed.length) {
        const why = `CI ist rot (${failed.map((r) => r.name).join(", ")}).`;
        settle(job, "held", `Kein Auto-Merge: ${why}`);
        await notify(p, why);
        continue;
      }
      const ready = runs.length > 0 && runs.every((r) => r.status === "completed");
      if (!ready) {
        if (now - (job.finishedAt ?? now) > MERGE_GIVE_UP_MS) {
          settle(job, "held", "Kein Auto-Merge: CI meldet sich nicht.");
          await notify(p, "CI meldet sich nicht.");
        }
        continue;
      }
      // settings or the PR may have changed while CI ran
      const why = await gateNow(p, resultOf(job).details?.verdict);
      if (why) {
        settle(job, "held", `Kein Auto-Merge: ${why}`);
        await notify(p, why);
        continue;
      }
      await gh(
        `/repos/${p.repo}/pulls/${p.number}/merge`,
        { method: "PUT", body: JSON.stringify({ sha: p.headSha, merge_method: "merge" }) },
        { contents: "write", pull_requests: "write" },
      );
      settle(job, "merged", "Gemergt.");
      if (job.requestId) await markRequestMerged(job.requestId, now);
    } catch (e) {
      console.error(`Merge von Wunsch-PR #${p.number} fehlgeschlagen: ${redact((e as Error).message)}`);
      if (now - (job.finishedAt ?? now) > MERGE_GIVE_UP_MS) {
        settle(job, "held", "Kein Auto-Merge: GitHub lehnt den Merge ab.");
        await notify(p, "GitHub lehnt den Merge ab.");
      }
    }
  }
}
