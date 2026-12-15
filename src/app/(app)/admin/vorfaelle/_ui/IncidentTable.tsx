"use client";

import Link from "next/link";
import { Table } from "antd";
import { StatusBadge } from "@/app/_ui/StatusBadge";
import { fmt, INCIDENT_STATUS, JOB_STATUS } from "../../_ui/labels";

export type IncidentRow = {
  id: string;
  status: string;
  source: string;
  title: string;
  updatedAt: number;
  alertCount: number;
  lastJob: { id: string; status: string; outcome: string | null; summary: string | null } | null;
};

export function IncidentTable({ rows }: { rows: IncidentRow[] }) {
  return (
    <Table
      rowKey="id"
      size="middle"
      scroll={{ x: 900 }}
      dataSource={rows}
      pagination={{ pageSize: 50 }}
      locale={{ emptyText: "Keine Vorfälle." }}
      columns={[
        {
          title: "Status",
          dataIndex: "status",
          filters: Object.entries(INCIDENT_STATUS).map(([value, s]) => ({ value, text: s.label })),
          onFilter: (v, r) => r.status === v,
          render: (s: string) => <StatusBadge labels={INCIDENT_STATUS} value={s} />,
        },
        { title: "Zuletzt", dataIndex: "updatedAt", render: (t: number) => fmt(t) },
        { title: "Quelle", dataIndex: "source" },
        { title: "Titel", dataIndex: "title", render: (t: string, r) => <Link href={`/admin/vorfaelle/${r.id}`}>{t}</Link> },
        { title: "Meldungen", dataIndex: "alertCount" },
        {
          title: "Letzter Job",
          dataIndex: "lastJob",
          render: (j: IncidentRow["lastJob"]) =>
            j ? <Link href={`/admin/jobs/${j.id}`}><StatusBadge labels={JOB_STATUS} value={j.status} /></Link> : "–",
        },
        { title: "Ergebnis", key: "result", ellipsis: true, render: (_, r) => (r.lastJob ? [r.lastJob.outcome, r.lastJob.summary].filter(Boolean).join(": ") || "–" : "–") },
      ]}
    />
  );
}
