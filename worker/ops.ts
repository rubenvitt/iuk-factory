import { mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Job, Session } from "./api.ts";
import { runClaude } from "./claude.ts";

/**
 * Ops job: the agent's report decides the outcome (a missing report counts as escalation on the web side).
 * A subscription limit fails the job, which escalates: alerts must not wait for the limit to lift.
 */
export async function runOpsJob(job: Job, session: Session): Promise<void> {
  const cwd = join(tmpdir(), `job-${job.id}`);
  mkdirSync(cwd, { recursive: true });
  try {
    const r = await runClaude({
      ...job.claude,
      prompt: job.prompt,
      cwd,
      allowedTools: job.claude.settings.permissions?.allow,
      env: session.env,
      onLine: session.onLine,
    });
    if (r.kind === "ok") return await session.finish({ status: "done", costUsd: r.costUsd });
    const error = r.kind === "rate_limited" ? "rate_limit" : (r.message ?? r.kind);
    await session.finish({ status: "failed", costUsd: r.costUsd, error });
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}
