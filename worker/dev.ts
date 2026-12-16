import { execFile } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import type { Job, Session } from "./api.ts";
import { runClaude } from "./claude.ts";

const run = promisify(execFile);

const IDENTITY = {
  GIT_AUTHOR_NAME: "IUK-Factory",
  GIT_AUTHOR_EMAIL: "factory@iuk-ue.de",
  GIT_COMMITTER_NAME: "IUK-Factory",
  GIT_COMMITTER_EMAIL: "factory@iuk-ue.de",
};

/** Shared, content-addressed pnpm store on the disk volume: HOME is a small tmpfs that the store would overflow. */
export const STORE_DIR = ".pnpm-store";
export const pnpmInstallArgs = (workDir: string): string[] => ["install", "--frozen-lockfile", "--store-dir", join(workDir, STORE_DIR)];

const redact = (s: string) => s.replace(/x-access-token:[^@\s]*@/g, "x-access-token:***@");

async function sh(cwd: string, cmd: string, ...args: string[]): Promise<string> {
  try {
    const env: NodeJS.ProcessEnv = { ...process.env, ...IDENTITY, GIT_TERMINAL_PROMPT: "0" };
    // the image sets NODE_ENV=production for `web`; setup should see what the agent sees (no NODE_ENV)
    delete env.NODE_ENV;
    return (await run(cmd, args, { cwd, env, maxBuffer: 64 << 20 })).stdout;
  } catch (e) {
    const err = e as { stderr?: string; message?: string };
    throw new Error(redact(`${cmd} ${args[0]} fehlgeschlagen: ${(err.stderr || err.message || "").trim().slice(-2_000)}`));
  }
}

const isReview = (job: Job) => job.kind === "update_review" || job.kind === "feature_review";

function cloneUrl(repo: string, token?: string): string {
  const url = new URL(`https://github.com/${repo}.git`);
  if (token) {
    url.username = "x-access-token";
    url.password = token;
  }
  return url.href;
}

/**
 * Fresh clone of `main` on branch `factory/<jobId>`, LFS media, dependencies when the repo is a pnpm project.
 * The clone token is used here only: for a review the PR head is fetched as local branch `pr` first, then the
 * remote loses the token, so the agent never finds it in `.git/config`.
 */
async function prepare(job: Job, workDir: string): Promise<string> {
  mkdirSync(workDir, { recursive: true });
  for (const entry of readdirSync(workDir)) if (entry !== STORE_DIR) rmSync(join(workDir, entry), { recursive: true, force: true });
  const repo = join(workDir, "repo");
  const name = job.repo ?? "";
  await sh(workDir, "git", "clone", "-q", "--depth", "50", "--branch", "main", cloneUrl(name, job.cloneToken), repo);
  const pr = (job.payload as { number?: unknown } | null)?.number;
  if (isReview(job) && Number.isInteger(pr))
    await sh(repo, "git", "fetch", "-q", "--depth", "50", "origin", `pull/${pr}/head:pr`);
  await sh(repo, "git", "lfs", "pull");
  await sh(repo, "git", "remote", "set-url", "origin", cloneUrl(name));
  await sh(repo, "git", "switch", "-q", "-c", `factory/${job.id}`);
  await sh(repo, "git", "config", "user.name", IDENTITY.GIT_AUTHOR_NAME);
  await sh(repo, "git", "config", "user.email", IDENTITY.GIT_AUTHOR_EMAIL);
  // iuk-server (update reviews) has no lockfile
  if (existsSync(join(repo, "pnpm-lock.yaml"))) await sh(repo, "pnpm", ...pnpmInstallArgs(workDir));
  return repo;
}

/**
 * Dev job in a throwaway work dir. Commits leave as a bundle (`HEAD` on top of `origin/main`); `web` squashes
 * and publishes it. A subscription limit pauses the job until the reset; the request stays in progress.
 */
export async function runDevJob(
  job: Job,
  session: Session,
  opts: { workDir: string } = { workDir: "/work" },
): Promise<void> {
  let repo: string;
  try {
    repo = await prepare(job, opts.workDir);
  } catch (e) {
    return session.finish({ status: "failed", error: `Vorbereitung fehlgeschlagen: ${(e as Error).message}` });
  }

  // the agent's own `pnpm install` (a review switches to the PR's lockfile) must not fill the tmpfs HOME
  const env = { ...session.env, ...IDENTITY, pnpm_config_store_dir: join(opts.workDir, STORE_DIR) };
  const r = await runClaude({ ...job.claude, prompt: job.prompt, cwd: repo, env, onLine: session.onLine });
  if (r.kind === "rate_limited") return session.finish({ status: "paused", resumeAt: r.resetAt, costUsd: r.costUsd });
  if (r.kind !== "ok") return session.finish({ status: "failed", costUsd: r.costUsd, error: r.message ?? r.kind });

  // a review only reports; whatever it checked out stays here
  if (!isReview(job)) {
    const [head, main] = (await sh(repo, "git", "rev-parse", "HEAD", "origin/main")).trim().split("\n");
    if (head !== main) {
      const bundle = join(opts.workDir, "out.bundle");
      await sh(repo, "git", "bundle", "create", "-q", bundle, "HEAD", "^origin/main");
      await session.uploadBundle(bundle);
    }
  }
  await session.finish({ status: "done", costUsd: r.costUsd });
}
