"use client";

import { useState } from "react";
import { Alert, Button } from "antd";
import { startGithubApp } from "../einstellungen/actions";

/** Fetches a fresh manifest only on click (the state is single use) and posts it to GitHub. */
export function GithubAppButton({ label = "GitHub-App anlegen" }: { label?: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  async function start() {
    setBusy(true);
    setError(undefined);
    try {
      const res = await startGithubApp();
      if (!res.ok) return setError(res.error);
      const form = document.createElement("form");
      form.method = "post";
      form.action = res.action;
      const input = document.createElement("input");
      input.type = "hidden";
      input.name = "manifest";
      input.value = res.manifest;
      form.append(input);
      document.body.append(form);
      form.submit();
    } catch {
      setError("Die App-Anlage konnte nicht gestartet werden.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Button type="primary" loading={busy} onClick={start}>
        {label}
      </Button>
      {error && <Alert type="error" title={error} style={{ marginTop: 8 }} />}
    </>
  );
}
