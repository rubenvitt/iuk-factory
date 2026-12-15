import { execFile } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { basename, join, matchesGlob } from "node:path";
import { promisify } from "node:util";
import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { requests, users } from "@/lib/db/schema";
import type { JobRow } from "@/lib/jobs";
import { getSetting } from "@/lib/settings";
import { bundlePath, dataDir } from "@/lib/transcripts";
import { cloneTokenFor, commentOnPr, gh, installationToken } from "./app";

const run = promisify(execFile);

class NoChangesError extends Error {}

export const redact = (s: string) => s.replace(/x-access-token:[^@\s]*@/g, "x-access-token:***@");

let remoteUrl = (repo: string, token: string) => `https://x-access-token:${token}@github.com/${repo}.git`;

/** Test seam: point pushes and fetches at a local bare repo; undefined restores GitHub. */
export function setRemoteUrlForTests(fn: ((repo: string, token: string) => string) | undefined): void {
  remoteUrl = fn ?? ((repo, token) => `https://x-access-token:${token}@github.com/${repo}.git`);
}

async function git(cwd: string, ...args: string[]): Promise<string> {
  try {
    const { stdout } = await run("git", args, { cwd, env: { ...process.env, GIT_TERMINAL_PROMPT: "0" }, maxBuffer: 64 << 20 });
    return stdout;
  } catch (e) {
    // fresh error without `cause`: the original carries the full argv, token included
    const err = e as { stderr?: string; message?: string };
    throw new Error(redact(`git ${args[0]} fehlgeschlagen: ${(err.stderr || err.message || "").trim()}`));
  }
}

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

export function slugify(text: string): string {
  return text
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/, "");
}

/** Branch suffix; the pushed branch is `factory/<jobId>-<slug>`. Shared with renderJob so worker and push agree. */
export function branchSlug(job: JobRow): string {
  if (job.kind === "update_sweep") return "update-sweep";
  if (job.kind === "update_review") return `review-${Number(payloadOf(job).number) || 0}`;
  return slugify(requestOf(job)?.title ?? "") || "wunsch";
}

// matchesGlob's `*`/`**` skip dot segments; the undotted second try reaches them, the plain first try keeps brace globs working.
const undot = (s: string) => s.split("/").map((seg) => (seg.startsWith(".") ? `\u0001${seg.slice(1)}` : seg)).join("/");

export function violations(paths: string[], globs: string[]): string[] {
  return paths.filter((p) => globs.some((g) => matchesGlob(p, g) || matchesGlob(undot(p), undot(g))));
}

const protectedGlobs = () => getSetting("protected_paths").split("\n").map((l) => l.trim()).filter(Boolean);

function mirrorDir(repo: string): string {
  return join(dataDir(), "repos", `${repo.replace("/", "__")}.git`);
}

/**
 * Imports the job's bundle into a local mirror of `repo` as `refs/factory/<jobId>` and lists every path it
 * changes against the merge base with main (renames listed as delete + add, so both sides are checked).
 */
export async function changedPaths(bundle: string, repo: string): Promise<string[]> {
  const jobId = basename(bundle, ".bundle");
  const dir = mirrorDir(repo);
  if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true });
    await git(dir, "init", "-q", "--bare");
  }
  // token only on the command line, never written to the mirror's config
  await git(dir, "fetch", "-q", remoteUrl(repo, await cloneTokenFor(repo)), "+refs/heads/main:refs/heads/main");
  await git(dir, "fetch", "-q", bundle, `+HEAD:refs/factory/${jobId}`);
  const base = (await git(dir, "merge-base", "main", `refs/factory/${jobId}`)).trim();
  const out = await git(dir, "diff", "--name-only", "--no-renames", "-z", base, `refs/factory/${jobId}`);
  return out.split("\0").filter(Boolean);
}

function scrubRequester(job: JobRow, text: string): string {
  const req = requestOf(job);
  const user = req && getDb().select().from(users).where(eq(users.id, req.userId)).get();
  if (!user) return text;
  const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const words = [req.description, user.email, user.name].filter((w) => w && w.length >= 3);
  return words.reduce((t, w) => t.replace(new RegExp(escape(w), "gi"), "[entfernt]"), text);
}

/** Checks the job's bundle against the protected paths, pushes it as `factory/<jobId>-<slug>` and opens a PR. */
export async function publishBundle(job: JobRow): Promise<{ prUrl: string } | { rejected: string[] }> {
  const repo = jobRepo(job);
  const branch = `factory/${job.id}-${branchSlug(job)}`;
  if (["main", "master"].includes(branch)) throw new Error(`Push auf ${branch} verweigert`);

  const paths = await changedPaths(bundlePath(job.id), repo);
  if (!paths.length) throw new NoChangesError();
  const rejected = violations(paths, protectedGlobs());
  if (rejected.length) return { rejected };

  const pushToken = await installationToken({ repo, permissions: { contents: "write" } });
  await git(mirrorDir(repo), "push", "-q", remoteUrl(repo, pushToken), `refs/factory/${job.id}:refs/heads/${branch}`);

  const details = resultOf(job).details ?? {};
  const title = scrubRequester(job, String(details.prTitle || job.summary || "Änderung der IUK-Factory"));
  const body = `${scrubRequester(job, String(details.prBody ?? ""))}\n\n---\nErstellt von der IUK-Factory (Job ${job.id}).`;
  const pr = await gh<{ html_url: string }>(`/repos/${repo}/pulls`, {
    method: "POST",
    body: JSON.stringify({ title, body, head: branch, base: "main", draft: false }),
  });
  return { prUrl: pr.html_url };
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
    job.outcome = "error";
    job.summary = `PR konnte nicht erstellt werden: ${msg}`;
  }
}

/** Finish hook for `update_review`: posts the agent's review as a PR comment. */
export async function onUpdateReviewFinished(job: JobRow): Promise<void> {
  if (job.status !== "done" || !job.summary) return;
  const details = resultOf(job).details ?? {};
  const body = [job.summary, details.body].filter(Boolean).join("\n\n");
  try {
    await commentOnPr(jobRepo(job), Number(payloadOf(job).number), `${body}\n\n---\nErstellt von der IUK-Factory (Job ${job.id}).`);
  } catch (e) {
    console.error(`Kommentar für Job ${job.id} fehlgeschlagen: ${redact((e as Error).message)}`);
  }
}
