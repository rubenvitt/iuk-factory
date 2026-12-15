"use client";

import { useState } from "react";
import { Alert, Button, Form, Input, Select } from "antd";
import { submitWish } from "../actions";

type Values = { title: string; description: string; module: string };

export function WunschFormular({ modules, disabled }: { modules: { key: string; title: string }[]; disabled: boolean }) {
  const [form] = Form.useForm<Values>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  async function onFinish(values: Values) {
    setBusy(true);
    setError(undefined);
    setDone(false);
    try {
      const res = await submitWish(values);
      if (res.ok) {
        form.resetFields();
        setDone(true);
      } else setError(res.error);
    } catch {
      setError("Das Einreichen ist fehlgeschlagen. Bitte versuche es erneut.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Form form={form} layout="vertical" onFinish={onFinish} disabled={disabled}>
      {done && <Alert type="success" message="Wunsch eingereicht." style={{ marginBottom: 16 }} />}
      {error && <Alert type="error" message={error} style={{ marginBottom: 16 }} />}
      <Form.Item name="title" label="Titel" rules={[{ required: true, min: 5, max: 120 }]}>
        <Input />
      </Form.Item>
      <Form.Item name="description" label="Beschreibung" rules={[{ required: true, min: 20, max: 4000 }]}>
        <Input.TextArea rows={6} showCount maxLength={4000} />
      </Form.Item>
      <Form.Item name="module" label="Modul" rules={[{ required: true }]}>
        <Select options={modules.map((m) => ({ value: m.key, label: m.title }))} />
      </Form.Item>
      <Button type="primary" htmlType="submit" loading={busy} disabled={disabled}>
        Wunsch einreichen
      </Button>
    </Form>
  );
}
