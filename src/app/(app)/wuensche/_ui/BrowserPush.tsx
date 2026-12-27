"use client";

import { useEffect, useState } from "react";
import { Alert, Button } from "antd";
import { removeBrowserPush, saveBrowserPush } from "../actions";

type State = "loading" | "unsupported" | "denied" | "off" | "on";

const supported = () => typeof window !== "undefined" && "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

async function registration(): Promise<ServiceWorkerRegistration> {
  return (await navigator.serviceWorker.getRegistration("/")) ?? navigator.serviceWorker.register("/sw.js", { scope: "/" });
}

const keyBytes = (b64url: string) => Uint8Array.from(atob(b64url.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));

/** Browser notifications for this device; `publicKey` is the factory's VAPID key. */
export function BrowserPush({ publicKey }: { publicKey: string }) {
  const [state, setState] = useState<State>("loading");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  useEffect(() => {
    // all async, so the effect itself never sets state synchronously
    void (async () => {
      if (!supported()) return "unsupported" as const;
      if (Notification.permission === "denied") return "denied" as const;
      const sub = await (await registration()).pushManager.getSubscription();
      return sub ? ("on" as const) : ("off" as const);
    })()
      .catch(() => "off" as const)
      .then(setState);
  }, []);

  async function turnOn() {
    setBusy(true);
    setError(undefined);
    try {
      if ((await Notification.requestPermission()) !== "granted") return setState("denied");
      const reg = await registration();
      await navigator.serviceWorker.ready;
      const sub =
        (await reg.pushManager.getSubscription()) ??
        (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(publicKey) }));
      const res = await saveBrowserPush(sub.toJSON() as { endpoint: string; keys: { p256dh: string; auth: string } });
      if (!res.ok) throw new Error(res.error);
      setState("on");
    } catch (e) {
      setError((e as Error).message || "Einschalten fehlgeschlagen.");
    } finally {
      setBusy(false);
    }
  }

  async function turnOff() {
    setBusy(true);
    setError(undefined);
    try {
      const sub = await (await registration()).pushManager.getSubscription();
      if (sub) {
        await removeBrowserPush(sub.endpoint);
        await sub.unsubscribe();
      }
      setState("off");
    } catch {
      setError("Ausschalten fehlgeschlagen.");
    } finally {
      setBusy(false);
    }
  }

  if (state === "loading") return null;
  return (
    <>
      {error && <Alert type="error" title={error} style={{ marginBottom: 12 }} />}
      {state === "unsupported" && <p className="muted" style={{ margin: 0 }}>Dieser Browser kann keine Benachrichtigungen empfangen. Auf dem iPhone geht es nach „Zum Home-Bildschirm“.</p>}
      {state === "denied" && <p className="muted" style={{ margin: 0 }}>Benachrichtigungen sind für diese Seite im Browser gesperrt.</p>}
      {state === "off" && (
        <Button type="primary" onClick={turnOn} loading={busy}>
          In diesem Browser benachrichtigen
        </Button>
      )}
      {state === "on" && (
        <Button onClick={turnOff} loading={busy}>
          Browser-Benachrichtigungen ausschalten
        </Button>
      )}
    </>
  );
}
