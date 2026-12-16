import { eq } from "drizzle-orm";
import { notFound } from "next/navigation";
import { requireAdmin } from "@/auth";
import { getDb } from "@/lib/db";
import { incidents, requests } from "@/lib/db/schema";
import { getJob } from "@/lib/jobs";
import { PageHeader } from "@/app/_ui/PageHeader";
import { JobDetail } from "./_ui/JobDetail";
import { Transkript } from "./_ui/Transkript";

export const dynamic = "force-dynamic";

export default async function JobPage({ params }: { params: Promise<{ id: string }> }) {
  await requireAdmin();
  const job = getJob((await params).id);
  if (!job) notFound();
  const db = getDb();
  const incident = job.incidentId ? db.select({ id: incidents.id, title: incidents.title }).from(incidents).where(eq(incidents.id, job.incidentId)).get() : undefined;
  const request = job.requestId ? db.select({ title: requests.title, description: requests.description }).from(requests).where(eq(requests.id, job.requestId)).get() : undefined;
  let result: { prUrl?: unknown } & Record<string, unknown> = {};
  try {
    result = JSON.parse(job.result ?? "{}");
  } catch {}
  return (
    <>
      <PageHeader
        title={
          <>
            Job <span className="mono">{job.id}</span>
          </>
        }
        description="Bericht, Auftrag und Transkript dieses Laufs."
      />
      <JobDetail
        job={{
          id: job.id,
          kind: job.kind,
          role: job.role,
          status: job.status,
          outcome: job.outcome,
          summary: job.summary,
          createdAt: job.createdAt,
          startedAt: job.startedAt,
          finishedAt: job.finishedAt,
          resumeAt: job.resumeAt,
          costUsd: job.costUsd,
          payload: job.payload,
          result: job.result ? JSON.stringify(result, null, 2) : null,
          prUrl: typeof result.prUrl === "string" ? result.prUrl : null,
        }}
        incident={incident ?? null}
        request={request ?? null}
      />
      <h2 className="section-title">Transkript</h2>
      <Transkript jobId={job.id} />
    </>
  );
}
