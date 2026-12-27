"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Alert, Button, Input, Space } from "antd";
import { setNotifications } from "../actions";

/** `url` is the personal topic (https), null while pushes are off. */
export function Benachrichtigungen({ url }: { url: string | null }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  async function toggle(on: boolean) {
    setBusy(true);
    setError(undefined);
    try {
      const res = await setNotifications(on);
      if (!res.ok) setError(res.error);
    } catch {
      setError("Das hat nicht geklappt. Bitte versuche es erneut.");
    } finally {
      setBusy(false);
      router.refresh();
    }
  }

  return (
    <>
      {error && <Alert type="error" title={error} style={{ marginBottom: 16 }} />}
      {url ? (
        <Space orientation="vertical" style={{ width: "100%" }}>
          <p style={{ margin: 0 }}>Abonniere dieses Thema in der ntfy-App. Du bekommst dann Rückfragen und Ergebnisse als Mitteilung.</p>
          <Space.Compact style={{ width: "100%" }}>
            <Input readOnly value={url} aria-label="Thema für ntfy" style={{ fontFamily: "var(--mono)" }} />
            <Button href={url.replace(/^https?:\/\//, "ntfy://")}>In ntfy öffnen</Button>
          </Space.Compact>
          <Button onClick={() => toggle(false)} loading={busy}>
            Benachrichtigungen ausschalten
          </Button>
        </Space>
      ) : (
        <Button type="primary" onClick={() => toggle(true)} loading={busy}>
          Benachrichtigungen einschalten
        </Button>
      )}
    </>
  );
}
