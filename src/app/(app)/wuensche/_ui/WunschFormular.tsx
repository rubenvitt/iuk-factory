"use client";

import { useState } from "react";
import { Alert, Button, Form, Input, Select } from "antd";
import { submitWish } from "../actions";

type Values = { title: string; description: string; module: string };

export function WunschFormular({ modules, disabled }: { modules: string[]; disabled: boolean }) {
  const [form] = Form.useForm<Values>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  async function onFinish(values: Values) {
    setBusy(true);
    setError(undefined);
    const res = await submitWish(values);
    setBusy(false);
    if (res.ok) form.resetFields();
    else setError(res.error);
  }

  return (
    <Form form={form} layout="vertical" onFinish={onFinish} disabled={disabled}>
      {error && <Alert type="error" message={error} style={{ marginBottom: 16 }} />}
      <Form.Item name="title" label="Titel" rules={[{ required: true, min: 5, max: 120 }]}>
        <Input />
      </Form.Item>
      <Form.Item name="description" label="Beschreibung" rules={[{ required: true, min: 20, max: 4000 }]}>
        <Input.TextArea rows={6} showCount maxLength={4000} />
      </Form.Item>
      <Form.Item name="module" label="Modul" rules={[{ required: true }]}>
        <Select options={modules.map((m) => ({ value: m, label: m }))} />
      </Form.Item>
      <Button type="primary" htmlType="submit" loading={busy} disabled={disabled}>
        Wunsch einreichen
      </Button>
    </Form>
  );
}
