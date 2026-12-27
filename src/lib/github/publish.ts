import { execFile } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { basename, join, matchesGlob } from "node:path";
import { promisify } from "node:util";
import { and, eq } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { requestMessages, requests, users } from "@/lib/db/schema";
import type { JobRow } from "@/lib/jobs";
import { getSetting } from "@/lib/settings";
import { bundlePath, dataDir } from "@/lib/transcripts";
import { cloneTokenFor, commentOnPr, gh, installationToken } from "./app";
import { autoMerge } from "./automerge";

const run = promisify(execFile);

class NoChangesError extends Error {}

export const redact = (s: string) => s.replace(/x-access-token:[^@\s]*@/g, "x-access-token:***@");

let remoteUrl = (repo: string, token: string) => `https://x-access-token:${token}@github.com/${repo}.git`;

/** Test seam: point pushes and fetches at a local bare repo; undefined restores GitHub. */
export function setRemoteUrlForTests(fn: ((repo: string, token: string) => string) | undefined): void {
  remoteUrl = fn ?? ((repo, token) => `https://x-access-token:${token}@github.com/${repo}.git`);
}

async function gitWith(extraEnv: Record<string, string>, cwd: string, ...args: string[]): Promise<string> {
  try {
    const env = { ...process.env, ...extraEnv, GIT_TERMINAL_PROMPT: "0" };
    const { stdout } = await run("git", args, { cwd, env, maxBuffer: 64 << 20 });
    return stdout;
  } catch (e) {
    // fresh error without `cause`: the original carries the full argv, token included
    const err = e as { stderr?: string; message?: string };
    throw new Error(redact(`git ${args[0]} fehlgeschlagen: ${(err.stderr || err.message || "").trim()}`));
  }
}

const git = (cwd: string, ...args: string[]) => gitWith({}, cwd, ...args);

const payloadOf = (job: JobRow) => JSON.parse(job.payload || "{}") as Record<string, unknown>;
const resultOf = (job: JobRow) => JSON.parse(job.result ?? "{}") as Record<string, unknown> & { details?: Record<string, unknown> };

function requestOf(job: JobRow) {
  return job.requestId ? getDb().select().from(requests).where(eq(requests.id, job.requestId)).get() : undefined;
}

/** Target repo of a dev job: features go to the suite, update jobs name theirs in the payload. */
export function jobRepo(job: JobRow): string {
  const repo = job.kind === "feature" ? getSetting("suite_repo") : String(payloadOf(job).repo ?? "");
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new Error(`Ungültiges Repo: ${repo}`);
  return repo;
}

const lower = (s: string) => s.toLowerCase();
// matchesGlob's `*`/`**` skip dot segments; the undotted second try reaches them, the plain first try keeps brace globs working.
const undot = (s: string) => s.split("/").map((seg) => (seg.startsWith(".") ? `\u0001${seg.slice(1)}` : seg)).join("/");

/** Fail-closed: case-insensitive, and dot files count like any other file. */
export function violations(paths: string[], globs: string[]): string[] {
  return paths.filter((p) =>
    globs.some((g) => matchesGlob(lower(p), lower(g)) || matchesGlob(undot(lower(p)), undot(lower(g)))),
  );
}

const protectedGlobs = () => getSetting("protected_paths").split("\n").map((l) => l.trim()).filter(Boolean);

function mirrorDir(repo: string): string {
  return join(dataDir(), "repos", `${repo.replace("/", "__")}.git`);
}

/** The mirror holds only `refs/heads/main` and `refs/factory/*`; anything else (tags above all) could shadow `main`. */
async function pruneRefs(dir: string): Promise<void> {
  const refs = (await git(dir, "for-each-ref", "--format=%(refname)")).split("\n").filter(Boolean);
  for (const ref of refs) if (ref !== "refs/heads/main" && !ref.startsWith("refs/factory/")) await git(dir, "update-ref", "-d", ref);
}

const FACTORY_IDENTITY = {
  GIT_AUTHOR_NAME: "IUK-Factory",
  GIT_AUTHOR_EMAIL: "factory@iuk-ue.de",
  GIT_COMMITTER_NAME: "IUK-Factory",
  GIT_COMMITTER_EMAIL: "factory@iuk-ue.de",
};

/**
 * Imports the bundle's HEAD into the mirror (never its tags or other refs) and squashes it into one commit by the
 * factory identity on top of its merge base with the real `refs/heads/main`. The agent's own commits, messages and
 * authors never leave the server. `paths` is the squashed commit's tree diff (renames as delete + add).
 */
async function squashBundle(
  bundle: string,
  repo: string,
  message: string,
): Promise<{ dir: string; base: string; commit: string; paths: string[] }> {
  const jobId = basename(bundle, ".bundle");
  const ref = `refs/factory/${jobId}`;
  const dir = mirrorDir(repo);
  if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true });
    await git(dir, "init", "-q", "--bare");
  }
  await pruneRefs(dir);
  // token only on the command line, never written to the mirror's config
  await git(dir, "fetch", "-q", "--no-tags", remoteUrl(repo, await cloneTokenFor(repo)), "+refs/heads/main:refs/heads/main");
  await git(dir, "fetch", "-q", "--no-tags", bundle, `+HEAD:${ref}`);
  await pruneRefs(dir);
  const base = (await git(dir, "merge-base", "refs/heads/main", ref)).trim();
  const commit = (
    await gitWith(FACTORY_IDENTITY, dir, "commit-tree", "--no-gpg-sign", `${ref}^{tree}`, "-p", base, "-m", message)
  ).trim();
  const out = await git(dir, "diff", "--name-only", "--no-renames", "-z", base, commit);
  return { dir, base, commit, paths: out.split("\0").filter(Boolean) };
}

/** Paths the job's PR would change, i.e. the squashed bundle against its merge base with main. */
export async function changedPaths(bundle: string, repo: string): Promise<string[]> {
  return (await squashBundle(bundle, repo, "Prüfung")).paths;
}

function scrubRequester(job: JobRow, text: string): string {
  const req = requestOf(job);
  const user = req && getDb().select().from(users).where(eq(users.id, req.userId)).get();
  if (!req || !user) return text;
  const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const exact = (t: string, w: string) => t.replace(new RegExp(escape(w), "gi"), "[entfernt]");
  const word = (t: string, w: string) => t.replace(new RegExp(`(?<![\\p{L}\\p{N}])${escape(w)}(?![\\p{L}\\p{N}])`, "giu"), "[entfernt]");
  let out = req.description.length >= 3 ? exact(text, req.description) : text;
  // the requester's answers are their words too
  const answers = getDb().select({ body: requestMessages.body }).from(requestMessages).where(and(eq(requestMessages.requestId, req.id), eq(requestMessages.author, "user"))).all();
  for (const a of answers) if (a.body.length >= 12) out = exact(out, a.body);
  // whole name and local part at any length ("Li Xu"), single name parts only from 3 letters on
  for (const w of [user.email, user.name.trim(), user.email.split("@")[0]]) if (w) out = word(out, w);
  for (const w of user.name.split(/\s+/)) if (w.length >= 3) out = word(out, w);
  return out;
}

const SECRET_PATTERNS = [/\bsk-ant-[A-Za-z0-9_-]{20,}/, /\bgh[pousr]_[A-Za-z0-9]{36,}\b/, /\bgithub_pat_[A-Za-z0-9_]{22,}\b/];

/** What kind of secret a text holds (never the secret itself), or null. */
export function secretIn(...texts: string[]): string | null {
  const known = [getSetting("claude_oauth_token"), process.env.FACTORY_WORKER_TOKEN_OPS, process.env.FACTORY_WORKER_TOKEN_DEV, process.env.FACTORY_SECRET_KEY];
  for (const text of texts) {
    if (known.some((k) => k && k.length >= 8 && text.includes(k))) return "Token der Factory";
    const hit = SECRET_PATTERNS.find((p) => p.test(text));
    if (hit) return `Muster ${hit.source}`;
  }
  return null;
}

type DiffLine = { file: string; added: boolean; text: string };

/** Added and removed lines of the squashed commit; headers are told apart by position, not by a `+++` prefix. */
async function diffLines(dir: string, base: string, commit: string): Promise<DiffLine[]> {
  const out: DiffLine[] = [];
  let file = "";
  let header = false;
  for (const l of (await git(dir, "diff", "-U0", "--no-color", "--no-ext-diff", "--no-renames", base, commit)).split("\n")) {
    if (l.startsWith("diff --git ")) header = true;
    else if (l.startsWith("@@")) header = false;
    else if (header) file = /^(?:---|\+\+\+) [ab]\/(.*)$/.exec(l)?.[1] ?? file;
    else if (l[0] === "+" || l[0] === "-") out.push({ file, added: l[0] === "+", text: l.slice(1) });
  }
  return out;
}

// Retention periods, host env and the virus scanner are reviewed by hand, wherever they appear.
const PROTECTED_CONTENT = /retention|aufbewahr|l(ö|oe)schfrist|SUITE_HOST_|clam(av|d)/i;

const FOOTER = (jobId: string) => `Erstellt von der IUK-Factory (Job ${jobId}).`;

/** Squashes the job's bundle, checks it against the protected paths, pushes it as `factory/<jobId>` and opens a PR. */
type OpenedPr = { prUrl: string; number: number; headSha: string };
type GhPr = { html_url: string; number: number; head: { sha: string } };
const opened = (pr: GhPr): OpenedPr => ({ prUrl: pr.html_url, number: pr.number, headSha: pr.head.sha });

export async function publishBundle(job: JobRow): Promise<OpenedPr | { rejected: string[] }> {
  const repo = jobRepo(job);
  const branch = `factory/${job.id}`;
  if (!/^factory\/[A-Za-z0-9_-]+$/.test(branch)) throw new Error(`Ungültiger Branchname: ${branch}`);

  const details = resultOf(job).details ?? {};
  const title = scrubRequester(job, String(details.prTitle || job.summary || "Änderung der IUK-Factory"));
  const body = `${scrubRequester(job, String(details.prBody ?? ""))}\n\n---\n${FOOTER(job.id)}`;

  const { dir, base, commit, paths } = await squashBundle(bundlePath(job.id), repo, `${title}\n\n${FOOTER(job.id)}`);
  if (!paths.length) throw new NoChangesError();
  const rejected = violations(paths, protectedGlobs());
  if (rejected.length) return { rejected };
  const lines = await diffLines(dir, base, commit);
  const touched = [...new Set(lines.filter((l) => PROTECTED_CONTENT.test(l.text)).map((l) => l.file))];
  if (touched.length) return { rejected: touched };
  // context and removed lines may mention anything that is already public
  const secret = secretIn(title, body, lines.filter((l) => l.added).map((l) => l.text).join("\n"));
  if (secret) throw new Error(`Geheimnis im Ergebnis (${secret}), nichts veröffentlicht`);

  // idempotent for replays after a web restart: an existing branch or PR of this job is reused, never pushed over
  const [existingPr] = await gh<GhPr[]>(`/repos/${repo}/pulls?state=all&head=${repo.split("/")[0]}:${branch}`);
  if (existingPr) return opened(existingPr);
  const pushed = await git(dir, "ls-remote", remoteUrl(repo, await cloneTokenFor(repo)), `refs/heads/${branch}`);
  if (!pushed.trim()) {
    const pushToken = await installationToken({ repo, permissions: { contents: "write" } });
    await git(dir, "push", "-q", remoteUrl(repo, pushToken), `${commit}:refs/heads/${branch}`);
  }
  const pr = await gh<GhPr>(`/repos/${repo}/pulls`, {
    method: "POST",
    body: JSON.stringify({ title, body, head: branch, base: "main", draft: false }),
  });
  return opened(pr);
}

/** Finish hook for `feature` and `update_sweep`: turns the agent's bundle into a PR before the requests hook runs. */
export async function onDevJobFinished(job: JobRow): Promise<void> {
  if (job.status !== "done") return;
  const hasBundle = existsSync(bundlePath(job.id));
  const wantsPr = job.outcome === "pr" || (job.kind === "update_sweep" && hasBundle);
  if (!wantsPr) return;
  if (!hasBundle) {
    job.outcome = "infeasible";
    job.summary = "Keine Änderungen";
    return;
  }
  try {
    const r = await publishBundle(job);
    job.outcome = "prUrl" in r ? "pr_opened" : "rejected_paths";
    job.result = JSON.stringify({ ...resultOf(job), ...r });
  } catch (e) {
    if (e instanceof NoChangesError) {
      job.outcome = "infeasible";
      job.summary = "Keine Änderungen";
      return;
    }
    const msg = redact((e as Error).message);
    console.error(`PR für Job ${job.id} fehlgeschlagen: ${msg}`);
    job.outcome = "publish_failed";
    job.summary = `PR konnte nicht erstellt werden: ${msg}`;
  }
}

/** Finish hook for `update_review`: posts the agent's review as a PR comment, then tries auto-merge. */
export async function onUpdateReviewFinished(job: JobRow): Promise<void> {
  if (job.status !== "done" || !job.summary) return;
  const details = resultOf(job).details ?? {};
  const body = [job.summary, details.body].filter(Boolean).join("\n\n");
  const secret = secretIn(body);
  if (secret) {
    job.outcome = "publish_failed";
    job.summary = `Kommentar nicht gesendet: Geheimnis im Ergebnis (${secret})`;
    return;
  }
  const payload = payloadOf(job);
  let repo: string, number: number;
  try {
    [repo, number] = [jobRepo(job), Number(payload.number)];
    // a replayed hook (web restart) must not comment twice
    const comments = await gh<{ body?: string }[]>(`/repos/${repo}/issues/${number}/comments?per_page=100`);
    if (!comments.some((c) => c.body?.includes(FOOTER(job.id)))) await commentOnPr(repo, number, `${body}\n\n---\n${FOOTER(job.id)}`);
  } catch (e) {
    console.error(`Kommentar für Job ${job.id} fehlgeschlagen: ${redact((e as Error).message)}`);
    return;
  }
  let note: string;
  try {
    note = await autoMerge(job.id, repo, number, String(payload.headSha ?? ""), details.verdict);
  } catch (e) {
    console.error(`Auto-Merge für Job ${job.id} fehlgeschlagen: ${redact((e as Error).message)}`);
    note = "Kein Auto-Merge: Fehler bei GitHub, bitte von Hand mergen.";
  }
  if (note && !job.summary.endsWith(note)) job.summary = `${job.summary} ${note}`;
}
