"use client";

import { Table, Tag } from "antd";

export type WishRow = { id: string; title: string; module: string | null; status: string; prUrl: string | null; reason: string | null };

export const REQUEST_STATUS: Record<string, { label: string; color: string }> = {
  queued: { label: "Eingereicht", color: "default" },
  building: { label: "In Arbeit", color: "processing" },
  pr_open: { label: "PR offen", color: "success" },
  unclear: { label: "Rückfrage nötig", color: "warning" },
  failed: { label: "Fehlgeschlagen", color: "error" },
  cancelled: { label: "Abgebrochen", color: "default" },
};

export function WunschListe({ rows }: { rows: WishRow[] }) {
  return (
    <Table
      rowKey="id"
      dataSource={rows}
      pagination={false}
      locale={{ emptyText: "Noch keine Wünsche." }}
      columns={[
        { title: "Titel", dataIndex: "title" },
        { title: "Modul", dataIndex: "module" },
        { title: "Status", dataIndex: "status", render: (s: string) => <Tag color={REQUEST_STATUS[s]?.color}>{REQUEST_STATUS[s]?.label ?? s}</Tag> },
        { title: "PR", dataIndex: "prUrl", render: (u: string | null) => u && <a href={u} target="_blank" rel="noreferrer">PR öffnen</a> },
        { title: "Begründung", dataIndex: "reason" },
      ]}
    />
  );
}
