"use client";

import { Table, Tag } from "antd";
import { REQUEST_STATUS } from "@/lib/labels";

export type WishRow = { id: string; title: string; module: string | null; status: string; prUrl: string | null; reason: string | null };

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
