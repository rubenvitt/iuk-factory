import { timingSafeEqual } from "node:crypto";
import { getJob, roleOf, type JobRow, type Role } from "./jobs";

function same(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

export function workerRole(req: Request): Role | null {
  const m = /^Bearer (.+)$/.exec(req.headers.get("authorization") ?? "");
  if (!m) return null;
  for (const role of ["ops", "dev"] as const) {
    const token = process.env[`FACTORY_WORKER_TOKEN_${role.toUpperCase()}`];
    if (token && same(m[1], token)) return role;
  }
  return null;
}

/** 401 without valid token, 404 for unknown job, 403 for a job of the other role. */
export function authJob(req: Request, id: string): { job: JobRow } | { error: Response } {
  const role = workerRole(req);
  if (!role) return { error: new Response("Unauthorized", { status: 401 }) };
  const job = getJob(id);
  if (!job) return { error: new Response("Not found", { status: 404 }) };
  if (roleOf(job.kind) !== role) return { error: new Response("Forbidden", { status: 403 }) };
  return { job };
}
