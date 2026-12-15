"use client";

import { useState, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Alert, Button, Card, Col, Input, Row, Space, Statistic, Tag, theme } from "antd";
import { saveSettings } from "../einstellungen/actions";
import { GithubAppButton } from "./GithubAppButton";
import { fmt, KIND_LABEL } from "./labels";

const YEAR_MS = 365 * 86_400_000;

type Props = {
  setup: { appSlug: string | null; appCreated: boolean; installed: boolean; claudeToken: boolean; ntfy: boolean; factoryUsers: boolean };
  running: { id: string; kind: string; startedAt: number | null }[];
  queued: number;
  openIncidents: number;
  subscription: { tokenSetAt: number | null; pausedUntil: number | null };
  wishes: { used: number; global: number };
};

function SecretField({ settingKey, placeholder }: { settingKey: "claude_oauth_token" | "ntfy_url"; placeholder: string }) {
  const router = useRouter();
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  async function save() {
    setBusy(true);
    setError(undefined);
    try {
      const res = await saveSettings({ [settingKey]: value });
      if (!res.ok) return setError(res.error);
      setValue("");
      router.refresh();
    } catch {
      setError("Speichern fehlgeschlagen.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <Space.Compact style={{ width: "100%", maxWidth: 560 }}>
        <Input.Password value={value} onChange={(e) => setValue(e.target.value)} placeholder={placeholder} autoComplete="off" />
        <Button type="primary" loading={busy} disabled={!value.trim()} onClick={save}>
          Speichern
        </Button>
      </Space.Compact>
      {error && <Alert type="error" title={error} style={{ marginTop: 8 }} />}
    </>
  );
}

function Step({ done, title, children }: { done: boolean; title: string; children: ReactNode }) {
  const { token } = theme.useToken();
  return (
    <div style={{ padding: "12px 0", borderBottom: `1px solid ${token.colorBorderSecondary}` }}>
      <div style={{ marginBottom: 8 }}>
        <Tag color={done ? "success" : "default"} style={{ marginInlineEnd: 8 }}>{done ? "erledigt" : "offen"}</Tag>
        <strong>{title}</strong>
      </div>
      {children}
    </div>
  );
}

export function Overview({ setup, running, queued, openIncidents, subscription, wishes }: Props) {
  const complete = setup.appCreated && setup.installed && setup.claudeToken && setup.ntfy && setup.factoryUsers;
  return (
    <Space vertical size="large" style={{ width: "100%" }}>
      {!complete && (
        <Card title="Einrichtung">
          <Step done={setup.appCreated} title="GitHub-App anlegen">
            {setup.appCreated ? <span>App „{setup.appSlug}“ ist angelegt.</span> : <GithubAppButton />}
          </Step>
          <Step done={setup.installed} title="Repositories wählen">
            <p>iuk-suite und iuk-server für die App freigeben.</p>
            {/* plain link, no prefetch: the route rotates the single-use install state */}
            <Button href="/admin/github/installieren" disabled={!setup.appCreated}>
              Repositories wählen
            </Button>
          </Step>
          <Step done={setup.claudeToken} title="Claude-Token">
            <p>
              Lokal <code>claude setup-token</code> ausführen, im Browser mit dem Abo anmelden und den ausgegebenen Token hier
              einfügen. Er gilt ein Jahr.
            </p>
            <SecretField settingKey="claude_oauth_token" placeholder={setup.claudeToken ? "gesetzt – neuer Token ersetzt ihn" : "sk-ant-oat…"} />
          </Step>
          <Step done={setup.ntfy} title="ntfy-Adresse für Eskalationen">
            <p>Vollständige URL des ntfy-Themas, an das die Factory Eskalationen schickt.</p>
            <SecretField settingKey="ntfy_url" placeholder={setup.ntfy ? "gesetzt – neue Adresse ersetzt sie" : "https://ntfy.…/thema"} />
          </Step>
          <Step done={setup.factoryUsers} title="Pocket-ID-Gruppe factory">
            <p>
              Mitglieder der Gruppe <code>factory</code> dürfen Wünsche einreichen, <code>server-admin</code> darf alles. Erledigt,
              sobald sich jemand aus <code>factory</code> angemeldet hat.
            </p>
            <a href="https://id.iuk-ue.de/settings/admin/user-groups" target="_blank" rel="noreferrer">
              Gruppen in Pocket ID verwalten
            </a>
          </Step>
        </Card>
      )}
      <Row gutter={[16, 16]}>
        <Col xs={24} md={12} xl={8}>
          <Card title="Laufende Jobs">
            {running.length === 0
              ? "Keine."
              : running.map((j) => (
                  <div key={j.id}>
                    <Link href={`/admin/jobs/${j.id}`}>{KIND_LABEL[j.kind] ?? j.kind}</Link> seit {fmt(j.startedAt)}
                  </div>
                ))}
          </Card>
        </Col>
        <Col xs={24} md={12} xl={8}>
          <Card title="Warteschlange">
            <Statistic value={queued} suffix="Jobs" />
          </Card>
        </Col>
        <Col xs={24} md={12} xl={8}>
          <Card title="Offene Vorfälle">
            <Statistic value={openIncidents} />
            <Link href="/admin/vorfaelle">Zu den Vorfällen</Link>
          </Card>
        </Col>
        <Col xs={24} md={12} xl={8}>
          <Card title="Abo-Status">
            {subscription.pausedUntil ? (
              <Tag color="warning">pausiert bis {fmt(subscription.pausedUntil)}</Tag>
            ) : (
              <Tag color={setup.claudeToken ? "success" : "error"}>{setup.claudeToken ? "aktiv" : "kein Token"}</Tag>
            )}
            {subscription.tokenSetAt && (
              <p style={{ marginTop: 8 }}>
                Token gesetzt am {fmt(subscription.tokenSetAt)}, läuft ab am {fmt(subscription.tokenSetAt + YEAR_MS)}.
              </p>
            )}
          </Card>
        </Col>
        <Col xs={24} md={12} xl={8}>
          <Card title="Wünsche diese Woche">
            <Statistic value={wishes.used} suffix={`/ ${wishes.global}`} />
          </Card>
        </Col>
      </Row>
    </Space>
  );
}
