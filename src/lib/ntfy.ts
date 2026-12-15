import { getSetting } from "./settings";

export type NtfyMessage = { title: string; body: string; click?: string; priority?: number };

// HTTP headers must be latin-1; ntfy accepts RFC 2047 encoded words for everything else.
const header = (v: string) => (/^[\x20-\x7e]*$/.test(v) ? v : `=?UTF-8?B?${Buffer.from(v).toString("base64")}?=`);

/** POST to the configured ntfy topic; `attempts` (default 3) tries, `retryDelayMs` apart, throws after the last. */
export async function sendNtfy(msg: NtfyMessage, retryDelayMs = 5_000, attempts = 3): Promise<void> {
  const url = getSetting("ntfy_url");
  if (!url) throw new Error("ntfy_url nicht gesetzt");
  const headers: Record<string, string> = { Title: header(msg.title), Priority: String(msg.priority ?? 3) };
  if (msg.click) headers.Click = msg.click;
  let last: unknown;
  for (let attempt = 0; attempt < attempts; attempt++) {
    if (attempt > 0) await new Promise((r) => setTimeout(r, retryDelayMs));
    try {
      const res = await fetch(url, { method: "POST", headers, body: msg.body, signal: AbortSignal.timeout(10_000) });
      if (res.ok) return;
      last = new Error(`ntfy antwortete mit ${res.status}`);
    } catch (err) {
      last = err;
    }
  }
  throw last;
}
