"use client";

import Link from "next/link";
import { Card, Descriptions } from "antd";
import { StatusBadge } from "@/app/_ui/StatusBadge";
import { fmt, JOB_STATUS, KIND_LABEL } from "../../../_ui/labels";

type Props = {
  job: {
    id: string;
    kind: string;
    role: string;
    status: string;
    outcome: string | null;
    summary: string | null;
    createdAt: number;
    startedAt: number | null;
    finishedAt: number | null;
    resumeAt: number | null;
    costUsd: number | null;
    payload: string;
    result: string | null;
    prUrl: string | null;
  };
  incident: { id: string; title: string } | null;
  request: { title: string; description: string } | null;
};

const pre = { whiteSpace: "pre-wrap", wordBreak: "break-word", margin: 0, maxHeight: 400, overflow: "auto" } as const;

export function JobDetail({ job, incident, request }: Props) {
  return (
    <>
      <Descriptions
        bordered
        size="small"
        column={{ xs: 1, md: 2 }}
        items={[
          { key: "kind", label: "Art", children: KIND_LABEL[job.kind] ?? job.kind },
          { key: "status", label: "Status", children: <StatusBadge labels={JOB_STATUS} value={job.status} /> },
          { key: "outcome", label: "Ergebnis", children: job.outcome ?? "–" },
          { key: "role", label: "Worker", children: job.role },
          { key: "created", label: "Erstellt", children: fmt(job.createdAt) },
          { key: "started", label: "Gestartet", children: fmt(job.startedAt) },
          { key: "finished", label: "Beendet", children: fmt(job.finishedAt) },
          ...(job.resumeAt ? [{ key: "resume", label: "Fortsetzung ab", children: fmt(job.resumeAt) }] : []),
          { key: "cost", label: "Kosten (Schätzung)", children: job.costUsd == null ? "–" : `${job.costUsd.toFixed(4)} USD` },
          ...(job.prUrl ? [{ key: "pr", label: "PR", children: <a href={job.prUrl} target="_blank" rel="noreferrer">{job.prUrl}</a> }] : []),
          ...(incident ? [{ key: "incident", label: "Vorfall", children: <Link href={`/admin/vorfaelle/${incident.id}`}>{incident.title}</Link> }] : []),
        ]}
      />
      {request && (
        <Card title={`Wunsch: ${request.title}`} size="small" style={{ marginTop: 16 }}>
          <pre style={pre}>{request.description}</pre>
        </Card>
      )}
      <Card title="Bericht" size="small" style={{ marginTop: 16 }}>
        <pre style={pre}>{job.summary ?? "Noch kein Bericht."}</pre>
      </Card>
      {job.result && (
        <Card title="Details" size="small" style={{ marginTop: 16 }}>
          <pre style={pre}>{job.result}</pre>
        </Card>
      )}
      <Card title="Auftrag (Payload)" size="small" style={{ marginTop: 16 }}>
        <pre style={pre}>{job.payload}</pre>
      </Card>
    </>
  );
}
