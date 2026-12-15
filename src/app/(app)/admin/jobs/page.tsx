import { desc } from "drizzle-orm";
import { requireAdmin } from "@/auth";
import { getDb } from "@/lib/db";
import { jobs } from "@/lib/db/schema";
import { JobTable } from "./_ui/JobTable";

export const dynamic = "force-dynamic";

// shortcut: newest 500 jobs, filtered in the browser; move filters into the query once that is too few
const LIMIT = 500;

export default async function JobsPage() {
  await requireAdmin();
  const rows = getDb()
    .select({ id: jobs.id, kind: jobs.kind, status: jobs.status, outcome: jobs.outcome, summary: jobs.summary, createdAt: jobs.createdAt, costUsd: jobs.costUsd })
    .from(jobs)
    .orderBy(desc(jobs.createdAt))
    .limit(LIMIT)
    .all();
  return (
    <>
      <h2>Jobs</h2>
      <JobTable rows={rows} />
    </>
  );
}
