import { count, desc, inArray } from "drizzle-orm";
import { requireAdmin } from "@/auth";
import { getDb } from "@/lib/db";
import { alerts, incidents, jobs } from "@/lib/db/schema";
import { EmptyState } from "@/app/_ui/EmptyState";
import { PageHeader } from "@/app/_ui/PageHeader";
import { IncidentTable } from "./_ui/IncidentTable";

export const dynamic = "force-dynamic";

// shortcut: newest 300 incidents; add paging once that is too few
const LIMIT = 300;

function loadIncidents() {
  const db = getDb();
  const rows = db.select().from(incidents).orderBy(desc(incidents.updatedAt)).limit(LIMIT).all();
  const ids = rows.map((r) => r.id);
  const counts = new Map(
    db.select({ id: alerts.incidentId, n: count() }).from(alerts).where(inArray(alerts.incidentId, ids)).groupBy(alerts.incidentId).all().map((c) => [c.id, c.n]),
  );
  const lastJob = new Map<string, { id: string; status: string; outcome: string | null; summary: string | null }>();
  for (const j of db
    .select({ id: jobs.id, incidentId: jobs.incidentId, status: jobs.status, outcome: jobs.outcome, summary: jobs.summary })
    .from(jobs)
    .where(inArray(jobs.incidentId, ids))
    .orderBy(desc(jobs.createdAt))
    .all())
    if (!lastJob.has(j.incidentId!)) lastJob.set(j.incidentId!, j);
  return rows.map((r) => ({
    id: r.id,
    status: r.status,
    source: r.source,
    title: r.title,
    updatedAt: r.updatedAt,
    alertCount: counts.get(r.id) ?? 0,
    lastJob: lastJob.get(r.id) ?? null,
  }));
}

export default async function IncidentsPage() {
  await requireAdmin();
  const rows = loadIncidents();
  return (
    <>
      <PageHeader title="Vorfälle" description="Meldungen vom Server, zu Vorfällen zusammengefasst." />
      {rows.length === 0 ? (
        <EmptyState illustration="calm" title="Alles ruhig." text="Der Server hat nichts gemeldet. Neue Meldungen erscheinen hier." />
      ) : (
        <IncidentTable rows={rows} />
      )}
    </>
  );
}
