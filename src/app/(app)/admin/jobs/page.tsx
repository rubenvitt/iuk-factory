import { desc } from "drizzle-orm";
import { requireAdmin } from "@/auth";
import { getDb } from "@/lib/db";
import { jobs } from "@/lib/db/schema";
import { EmptyState } from "@/app/_ui/EmptyState";
import { PageHeader } from "@/app/_ui/PageHeader";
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
      <PageHeader title="Jobs" description="Alle Läufe der Agenten, die neuesten zuerst." />
      {rows.length === 0 ? (
        <EmptyState illustration="factory" title="Noch keine Jobs" text="Sobald ein Wunsch oder eine Server-Meldung eintrifft, erscheint der Lauf hier." />
      ) : (
        <JobTable rows={rows} />
      )}
    </>
  );
}
