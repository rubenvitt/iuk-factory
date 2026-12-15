"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Alert, Button, Card, Descriptions, Form, Input, InputNumber, Select, Space } from "antd";
import { GithubAppButton } from "../../_ui/GithubAppButton";
import { fmt } from "../../_ui/labels";
import { saveSettings, type SettingItem, type SettingsView } from "../actions";

function setText(item: SettingItem): string {
  if (!item.set) return "nicht gesetzt";
  return item.updatedAt ? `gesetzt am ${fmt(item.updatedAt)}` : "gesetzt (Umgebung)";
}

// a plain function, not a component: Form.Item injects value/onChange/id into its direct child
function input(item: SettingItem) {
  if (item.field === "secret")
    return <Input.Password autoComplete="off" placeholder={item.set ? "unverändert lassen" : "nicht gesetzt"} />;
  if (item.field === "select") return <Select options={item.options} style={{ width: 280 }} />;
  if (item.field === "number") return <InputNumber precision={0} style={{ width: 160 }} />;
  if (item.field === "textarea") return <Input.TextArea autoSize={{ minRows: 4, maxRows: 30 }} style={{ fontFamily: "var(--mono)" }} />;
  return <Input />;
}

function GroupForm({ title, items }: { title: string; items: SettingItem[] }) {
  const router = useRouter();
  const [form] = Form.useForm();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string }>();
  const initial = Object.fromEntries(items.map((i) => [i.key, i.field === "number" && i.value !== undefined ? Number(i.value) : i.value]));

  async function onFinish(values: Record<string, unknown>) {
    setBusy(true);
    setMsg(undefined);
    try {
      // only changed fields: untouched defaults (e.g. prompts) stay defaults instead of being frozen into the DB
      const str = (v: unknown) => (v == null ? "" : String(v));
      const changed = Object.entries(values).filter(([k, v]) => str(v) !== str(initial[k]));
      const res = await saveSettings(Object.fromEntries(changed.map(([k, v]) => [k, str(v)])));
      if (res.ok) {
        setMsg({ ok: true, text: "Gespeichert." });
        form.setFieldsValue(Object.fromEntries(items.filter((i) => i.field === "secret").map((i) => [i.key, ""])));
        router.refresh();
      } else setMsg({ ok: false, text: res.error });
    } catch {
      setMsg({ ok: false, text: "Speichern fehlgeschlagen." });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card title={title}>
      <Form form={form} layout="vertical" initialValues={initial} onFinish={onFinish}>
        {msg && <Alert type={msg.ok ? "success" : "error"} title={msg.text} style={{ marginBottom: 16 }} />}
        {items.map((item) => (
          <Form.Item key={item.key} name={item.key} label={item.label} extra={item.field === "secret" ? setText(item) : undefined}>
            {input(item)}
          </Form.Item>
        ))}
        <Button type="primary" htmlType="submit" loading={busy}>
          Speichern
        </Button>
      </Form>
    </Card>
  );
}

function ReadOnly({ title, items, extra }: { title: string; items: SettingItem[]; extra?: React.ReactNode }) {
  return (
    <Card title={title}>
      {extra}
      <Descriptions
        bordered
        size="small"
        column={1}
        items={items.map((i) => ({
          key: i.key,
          label: i.label,
          children: i.value !== undefined ? <span style={{ wordBreak: "break-all" }}>{i.value || "–"}</span> : setText(i),
        }))}
      />
    </Card>
  );
}

export function SettingsForm({ view, github }: { view: SettingsView; github: { slug: string | null; installationId: string | null } }) {
  return (
    <Space vertical size="large" style={{ width: "100%", maxWidth: 960 }}>
      {view.groups.map((g) => {
        if (g.items.some((i) => i.editable)) return <GroupForm key={g.title} title={g.title} items={g.items} />;
        if (g.title === "GitHub")
          return (
            <ReadOnly
              key={g.title}
              title="GitHub"
              items={g.items}
              extra={
                <div style={{ marginBottom: 16 }}>
                  {!github.slug ? (
                    <GithubAppButton />
                  ) : github.installationId ? (
                    <p>
                      App „{github.slug}“ ist installiert.{" "}
                      <a href={`https://github.com/settings/installations/${github.installationId}`} target="_blank" rel="noreferrer">
                        Repository-Auswahl ändern
                      </a>
                    </p>
                  ) : (
                    <p>
                      App „{github.slug}“ ist angelegt, aber nicht installiert. <a href="/admin/github/installieren">Repositories wählen</a>
                    </p>
                  )}
                </div>
              }
            />
          );
        return <ReadOnly key={g.title} title={g.title} items={g.items} />;
      })}
    </Space>
  );
}
