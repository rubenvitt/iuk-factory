import { timingSafeEqual } from "node:crypto";
import { getJob, hashJobToken, roleOf, type JobRow, type Role } from "./jobs";

function same(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

const bearer = (req: Request) => /^Bearer (.+)$/.exec(req.headers.get("authorization") ?? "")?.[1];

/** Role of a worker token; a job token is never a role token. */
export function workerRole(req: Request): Role | null {
  const token = bearer(req);
  if (!token) return null;
  for (const role of ["ops", "dev"] as const) {
    const expected = process.env[`FACTORY_WORKER_TOKEN_${role.toUpperCase()}`];
    if (expected && same(token, expected)) return role;
  }
  return null;
}

/**
 * The role token, or with `jobToken` also the token minted for this job's current claim (what the agent holds).
 * 401 without a valid token, 404 for an unknown job, 403 for a job of the other role, 409 when the job is not running.
 */
export function authJob(req: Request, id: string, opts: { jobToken?: boolean } = {}): { job: JobRow } | { error: Response } {
  const role = workerRole(req);
  const job = getJob(id);
  const token = bearer(req);
  const ownJob = !role && opts.jobToken && token && job?.jobTokenHash && same(hashJobToken(token), job.jobTokenHash);
  if (!role && !ownJob) return { error: new Response("Unauthorized", { status: 401 }) };
  if (!job) return { error: new Response("Not found", { status: 404 }) };
  if (role && roleOf(job.kind) !== role) return { error: new Response("Forbidden", { status: 403 }) };
  if (job.status !== "running") return { error: new Response("Job läuft nicht", { status: 409 }) };
  return { job };
}
