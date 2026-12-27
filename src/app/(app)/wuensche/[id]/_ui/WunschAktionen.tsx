"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Alert, Button, Form, Input, Popconfirm, Space } from "antd";
import { answerWish, closeWish } from "../../actions";

export function WunschAktionen({ id, canAnswer, canClose }: { id: string; canAnswer: boolean; canClose: boolean }) {
  const router = useRouter();
  const [form] = Form.useForm<{ answer: string }>();
  const [busy, setBusy] = useState<"answer" | "close">();
  const [error, setError] = useState<string>();

  async function run(kind: "answer" | "close", fn: () => Promise<{ ok: true } | { ok: false; error: string }>) {
    setBusy(kind);
    setError(undefined);
    try {
      const res = await fn();
      if (!res.ok) setError(res.error);
      else form.resetFields();
    } catch {
      setError("Das hat nicht geklappt. Bitte versuche es erneut.");
    } finally {
      setBusy(undefined);
      router.refresh();
    }
  }

  return (
    <>
      {error && <Alert type="error" title={error} style={{ marginBottom: 16 }} />}
      {canAnswer && (
        <Form form={form} layout="vertical" onFinish={(v) => run("answer", () => answerWish(id, v.answer))}>
          <Form.Item name="answer" label="Deine Antwort" rules={[{ required: true, min: 2, max: 4000 }]}>
            <Input.TextArea rows={4} showCount maxLength={4000} />
          </Form.Item>
          <Space wrap>
            <Button type="primary" htmlType="submit" loading={busy === "answer"}>
              Antwort senden
            </Button>
            {canClose && <CloseButton busy={busy === "close"} onConfirm={() => run("close", () => closeWish(id))} />}
          </Space>
        </Form>
      )}
      {!canAnswer && canClose && <CloseButton busy={busy === "close"} onConfirm={() => run("close", () => closeWish(id))} />}
    </>
  );
}

function CloseButton({ busy, onConfirm }: { busy: boolean; onConfirm: () => void }) {
  return (
    <Popconfirm title="Wunsch abschließen?" okText="Abschließen" cancelText="Zurück" onConfirm={onConfirm}>
      <Button loading={busy}>Abschließen</Button>
    </Popconfirm>
  );
}
