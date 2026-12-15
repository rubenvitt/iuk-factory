import { asc, desc, eq } from "drizzle-orm";
import { notFound } from "next/navigation";
import { requireAdmin } from "@/auth";
import { getDb } from "@/lib/db";
import { alerts, incidents, jobs } from "@/lib/db/schema";
import { JobTable } from "../../jobs/_ui/JobTable";
import { IncidentDetail } from "../_ui/IncidentDetail";

export const dynamic = "force-dynamic";

export default async function IncidentPage({ params }: { params: Promise<{ id: string }> }) {
  await requireAdmin();
  const db = getDb();
  const incident = db.select().from(incidents).where(eq(incidents.id, (await params).id)).get();
  if (!incident) notFound();
  const alertRows = db.select().from(alerts).where(eq(alerts.incidentId, incident.id)).orderBy(asc(alerts.receivedAt)).all();
  const jobRows = db
    .select({ id: jobs.id, kind: jobs.kind, status: jobs.status, outcome: jobs.outcome, summary: jobs.summary, createdAt: jobs.createdAt, costUsd: jobs.costUsd })
    .from(jobs)
    .where(eq(jobs.incidentId, incident.id))
    .orderBy(desc(jobs.createdAt))
    .all();
  return (
    <>
      <h2>{incident.title}</h2>
      <IncidentDetail incident={incident} alerts={alertRows} />
      <h3 style={{ marginTop: 32 }}>Jobs</h3>
      <JobTable rows={jobRows} pagination={false} />
    </>
  );
}
