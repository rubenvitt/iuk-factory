"use client";

import Link from "next/link";
import { Table } from "antd";
import { StatusBadge } from "@/app/_ui/StatusBadge";
import { REQUEST_STATUS } from "@/lib/labels";

export type WishRow = { id: string; title: string; module: string | null; status: string; prUrl: string | null; reason: string | null };

export function WunschListe({ rows }: { rows: WishRow[] }) {
  return (
    <Table
      rowKey="id"
      dataSource={rows}
      size="middle"
      scroll={{ x: 640 }}
      pagination={false}
      locale={{ emptyText: "Noch keine Wünsche." }}
      columns={[
        { title: "Titel", dataIndex: "title", render: (t: string, r) => <Link href={`/wuensche/${r.id}`}>{t}</Link> },
        { title: "Modul", dataIndex: "module" },
        {
          title: "Status",
          dataIndex: "status",
          render: (s: string, r) =>
            s === "question" ? (
              <Link href={`/wuensche/${r.id}`}>
                <StatusBadge labels={REQUEST_STATUS} value={s} />
              </Link>
            ) : (
              <StatusBadge labels={REQUEST_STATUS} value={s} />
            ),
        },
        { title: "PR", dataIndex: "prUrl", render: (u: string | null) => u && <a href={u} target="_blank" rel="noreferrer">PR öffnen</a> },
        { title: "Begründung", dataIndex: "reason" },
      ]}
    />
  );
}
