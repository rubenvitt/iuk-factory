"use client";

import Link from "next/link";
import { Table } from "antd";
import { StatusBadge } from "@/app/_ui/StatusBadge";
import { fmt, JOB_STATUS, KIND_LABEL } from "../../_ui/labels";

export type JobListRow = {
  id: string;
  kind: string;
  status: string;
  outcome: string | null;
  summary: string | null;
  createdAt: number;
  costUsd: number | null;
};

export function JobTable({ rows, pagination = true }: { rows: JobListRow[]; pagination?: boolean }) {
  return (
    <Table
      rowKey="id"
      size="middle"
      scroll={{ x: 800 }}
      dataSource={rows}
      pagination={pagination ? { pageSize: 50 } : false}
      locale={{ emptyText: "Keine Jobs." }}
      columns={[
        { title: "Erstellt", dataIndex: "createdAt", render: (t: number, r) => <Link href={`/admin/jobs/${r.id}`}>{fmt(t)}</Link> },
        {
          title: "Art",
          dataIndex: "kind",
          filters: Object.entries(KIND_LABEL).map(([value, text]) => ({ value, text })),
          onFilter: (v, r) => r.kind === v,
          render: (k: string) => KIND_LABEL[k] ?? k,
        },
        {
          title: "Status",
          dataIndex: "status",
          filters: Object.entries(JOB_STATUS).map(([value, s]) => ({ value, text: s.label })),
          onFilter: (v, r) => r.status === v,
          render: (s: string) => <StatusBadge labels={JOB_STATUS} value={s} />,
        },
        { title: "Ergebnis", dataIndex: "outcome" },
        { title: "Zusammenfassung", dataIndex: "summary", ellipsis: true },
        { title: "Kosten", dataIndex: "costUsd", render: (c: number | null) => (c == null ? "–" : `${c.toFixed(2)} USD`) },
      ]}
    />
  );
}
