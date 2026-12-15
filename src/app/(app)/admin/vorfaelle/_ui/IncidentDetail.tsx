"use client";

import { Descriptions, Table, Tag } from "antd";
import { fmt, INCIDENT_STATUS } from "../../_ui/labels";

type Props = {
  incident: { id: string; status: string; source: string; fingerprint: string; createdAt: number; updatedAt: number; lastJobAt: number | null; note: string | null };
  alerts: { id: string; source: string; title: string; body: string; receivedAt: number }[];
};

export function IncidentDetail({ incident, alerts }: Props) {
  return (
    <>
      <Descriptions
        bordered
        size="small"
        column={{ xs: 1, md: 2 }}
        items={[
          { key: "status", label: "Status", children: <Tag color={INCIDENT_STATUS[incident.status]?.color}>{INCIDENT_STATUS[incident.status]?.label ?? incident.status}</Tag> },
          { key: "source", label: "Quelle", children: incident.source },
          { key: "created", label: "Erste Meldung", children: fmt(incident.createdAt) },
          { key: "updated", label: "Zuletzt geändert", children: fmt(incident.updatedAt) },
          { key: "lastJob", label: "Letzter Job", children: fmt(incident.lastJobAt) },
          { key: "fp", label: "Fingerabdruck", children: <code>{incident.fingerprint.slice(0, 12)}</code> },
          ...(incident.note ? [{ key: "note", label: "Hinweis", children: incident.note }] : []),
        ]}
      />
      <h3 style={{ marginTop: 32 }}>Meldungen ({alerts.length})</h3>
      <Table
        rowKey="id"
        size="small"
        dataSource={alerts}
        pagination={{ pageSize: 50 }}
        columns={[
          { title: "Eingang", dataIndex: "receivedAt", render: (t: number) => fmt(t), width: 160 },
          { title: "Quelle", dataIndex: "source", width: 120 },
          { title: "Titel", dataIndex: "title" },
        ]}
        expandable={{ expandedRowRender: (a) => <pre style={{ whiteSpace: "pre-wrap", margin: 0 }}>{a.body}</pre> }}
      />
    </>
  );
}
