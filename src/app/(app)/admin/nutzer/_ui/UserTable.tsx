"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Alert, InputNumber, Switch, Table, Tag } from "antd";
import { fmt } from "../../_ui/labels";
import { setBlocked, setQuotaOverride } from "../actions";

export type UserRow = {
  id: string;
  name: string;
  email: string;
  groups: string[];
  used: number;
  limit: number;
  quotaOverride: number | null;
  blocked: boolean;
  lastSeenAt: number | null;
};

export function UserTable({ rows, selfId }: { rows: UserRow[]; selfId: string }) {
  const router = useRouter();
  const [error, setError] = useState<string>();

  async function run(action: () => Promise<{ ok: true } | { ok: false; error: string }>) {
    setError(undefined);
    try {
      const res = await action();
      if (!res.ok) setError(res.error);
    } catch {
      setError("Speichern fehlgeschlagen.");
    }
    router.refresh();
  }

  return (
    <>
      {error && <Alert type="error" title={error} style={{ marginBottom: 16 }} />}
      <Table
        rowKey="id"
        size="middle"
        scroll={{ x: 860 }}
        dataSource={rows}
        pagination={false}
        locale={{ emptyText: "Noch niemand angemeldet." }}
        columns={[
          { title: "Name", dataIndex: "name" },
          { title: "E-Mail", dataIndex: "email" },
          { title: "Gruppen", dataIndex: "groups", render: (g: string[]) => g.map((x) => <Tag key={x}>{x}</Tag>) },
          { title: "Kontingent diese Woche", key: "quota", render: (_, r) => `${r.used} / ${r.limit}` },
          {
            title: "Override",
            dataIndex: "quotaOverride",
            render: (v: number | null, r) => (
              <InputNumber
                key={`${r.id}-${v}`}
                min={0}
                max={100}
                precision={0}
                defaultValue={v ?? undefined}
                placeholder="Standard"
                style={{ width: 110 }}
                onBlur={(e) => {
                  const raw = e.target.value.trim();
                  const next = raw === "" ? null : Number(raw);
                  if (next !== v) void run(() => setQuotaOverride(r.id, next));
                }}
              />
            ),
          },
          {
            title: "Gesperrt",
            dataIndex: "blocked",
            render: (b: boolean, r) => <Switch checked={b} disabled={r.id === selfId && !b} onChange={(on) => void run(() => setBlocked(r.id, on))} />,
          },
          { title: "Zuletzt angemeldet", dataIndex: "lastSeenAt", render: (t: number | null) => fmt(t) },
        ]}
      />
    </>
  );
}
