"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Alert, Button, Popconfirm, Table, Tag } from "antd";
import { StatusBadge } from "@/app/_ui/StatusBadge";
import { REQUEST_STATUS } from "@/lib/labels";
import { fmt } from "../../_ui/labels";
import { cancelWish } from "../actions";

export type AdminWishRow = {
  id: string;
  title: string;
  module: string | null;
  status: string;
  prUrl: string | null;
  reason: string | null;
  refunded: number;
  createdAt: number;
  userName: string | null;
  userEmail: string | null;
  jobId: string | null;
};

export function WishTable({ rows }: { rows: AdminWishRow[] }) {
  const router = useRouter();
  const [error, setError] = useState<string>();

  async function cancel(id: string) {
    setError(undefined);
    try {
      const res = await cancelWish(id);
      if (!res.ok) setError(res.error);
    } catch {
      setError("Abbrechen fehlgeschlagen.");
    }
    router.refresh();
  }

  return (
    <>
      {error && <Alert type="error" title={error} style={{ marginBottom: 16 }} />}
      <Table
        rowKey="id"
        size="middle"
        scroll={{ x: 900 }}
        dataSource={rows}
        pagination={{ pageSize: 50 }}
        locale={{ emptyText: "Keine Wünsche." }}
        columns={[
          { title: "Eingereicht", dataIndex: "createdAt", render: (t: number) => fmt(t) },
          { title: "Nutzer", key: "user", render: (_, r) => (r.userName ? <span title={r.userEmail ?? ""}>{r.userName}</span> : "–") },
          { title: "Titel", dataIndex: "title", render: (t: string, r) => (r.jobId ? <Link href={`/admin/jobs/${r.jobId}`}>{t}</Link> : t) },
          { title: "Modul", dataIndex: "module" },
          {
            title: "Status",
            dataIndex: "status",
            filters: Object.entries(REQUEST_STATUS).map(([value, s]) => ({ value, text: s.label })),
            onFilter: (v, r) => r.status === v,
            render: (s: string, r) => (
              <>
                <StatusBadge labels={REQUEST_STATUS} value={s} />
                {r.refunded ? <Tag style={{ marginLeft: 8 }}>erstattet</Tag> : null}
              </>
            ),
          },
          { title: "PR", dataIndex: "prUrl", render: (u: string | null) => u && <a href={u} target="_blank" rel="noreferrer">PR öffnen</a> },
          { title: "Begründung", dataIndex: "reason", ellipsis: true },
          {
            title: "",
            key: "actions",
            render: (_, r) =>
              r.status === "queued" && (
                <Popconfirm title="Wunsch abbrechen?" description="Das Kontingent wird erstattet." okText="Abbrechen" cancelText="Zurück" onConfirm={() => cancel(r.id)}>
                  <Button size="small" danger>
                    Abbrechen
                  </Button>
                </Popconfirm>
              ),
          },
        ]}
      />
    </>
  );
}
