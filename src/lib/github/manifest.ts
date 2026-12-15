import { randomBytes, timingSafeEqual } from "node:crypto";
import { getSetting, setSetting } from "@/lib/settings";
import { resetTokenCache } from "./app";

export class ManifestStateError extends Error {}

export function buildManifest(baseUrl: string): object {
  return {
    name: `iuk-factory-${randomBytes(2).toString("hex")}`,
    url: baseUrl,
    redirect_url: `${baseUrl}/api/github/manifest/callback`,
    setup_url: `${baseUrl}/api/github/install/callback`,
    public: false,
    hook_attributes: { url: `${baseUrl}/api/github/webhook`, active: false },
    // deliberately no `workflows`: the factory can never change CI
    default_permissions: { contents: "write", pull_requests: "write", issues: "write", checks: "read", actions: "read", metadata: "read" },
    default_events: [],
  };
}

function baseUrl(): string {
  const url = process.env.AUTH_URL;
  if (!url) throw new Error("AUTH_URL fehlt");
  return url.replace(/\/+$/, "");
}

type StateKey = "github_manifest_state" | "github_install_state";

function newState(key: StateKey): string {
  const state = randomBytes(16).toString("hex");
  setSetting(key, state);
  return state;
}

/** Single use: a matching state is cleared, so a replayed callback fails. */
export function consumeState(key: StateKey, given: string): boolean {
  const expected = Buffer.from(getSetting(key));
  const g = Buffer.from(given);
  if (!expected.length || expected.length !== g.length || !timingSafeEqual(expected, g)) return false;
  setSetting(key, "");
  return true;
}

/** Form target and manifest for the admin page; the state is stored and checked once by the callback. */
export function startManifestFlow(): { action: string; manifest: string } {
  const state = newState("github_manifest_state");
  return { action: `https://github.com/settings/apps/new?state=${state}`, manifest: JSON.stringify(buildManifest(baseUrl())) };
}

/** Installation link; GitHub hands `state` on to the setup_url (install callback), which consumes it. */
export function installUrl(slug: string): string {
  return `https://github.com/apps/${encodeURIComponent(slug)}/installations/new?state=${newState("github_install_state")}`;
}

/** Verifies the state, converts the manifest code into app credentials and stores them; returns the app slug. */
export async function completeManifest(code: string, state: string): Promise<string> {
  if (!consumeState("github_manifest_state", state)) throw new ManifestStateError("Ungültiger oder abgelaufener state");

  const res = await fetch(`https://api.github.com/app-manifests/${encodeURIComponent(code)}/conversions`, {
    method: "POST",
    headers: { Accept: "application/vnd.github+json" },
  });
  if (!res.ok) throw new Error(`GitHub ${res.status}: Manifest-Umwandlung fehlgeschlagen`);
  const app = (await res.json()) as {
    id: number; slug: string; pem: string; client_id: string; client_secret: string; webhook_secret: string | null;
  };
  setSetting("github_app_id", String(app.id));
  setSetting("github_app_slug", app.slug);
  setSetting("github_app_private_key", app.pem);
  setSetting("github_client_id", app.client_id);
  setSetting("github_client_secret", app.client_secret);
  if (app.webhook_secret) setSetting("github_webhook_secret", app.webhook_secret);
  resetTokenCache(); // tokens of a previous app are worthless now
  return app.slug;
}
