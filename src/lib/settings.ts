import { eq } from "drizzle-orm";
import { decrypt, encrypt } from "./crypto";
import { getDb } from "./db";
import { settings } from "./db/schema";
import {
  DEFAULT_PROMPT_FEATURE,
  DEFAULT_PROMPT_FEATURE_REVIEW,
  DEFAULT_PROMPT_OPS,
  DEFAULT_PROMPT_UPDATE_REVIEW,
  DEFAULT_PROMPT_UPDATE_SWEEP,
} from "./prompts";

const PROTECTED_PATHS = [
  ".github/**",
  ".claude/**",
  "**/.env*",
  "**/*retention*",
  "**/*retention*/**",
  "compose.yaml",
  "Dockerfile",
  "clamd.files.conf",
  "apps/**",
].join("\n");

// Wish PRs touching these always go to a human, whatever the review agent says.
const FEATURE_REVIEW_PATHS = [
  "**/migrations/**",
  "**/_db/**",
  "**/actions.ts",
  "**/actions/**",
  "**/api/**",
  "**/package.json",
  "pnpm-lock.yaml",
  "pnpm-workspace.yaml",
  "patches/**",
  "scripts/**",
  "next.config.ts",
  "src/auth*",
  "src/**/auth/**",
  "src/core/**",
  "src/middleware*",
  "src/proxy*",
  "src/app/.well-known/**",
  "**/route.ts",
  "**/*.sql",
  "public/sw*",
].join("\n");

// secret = stored AES-256-GCM encrypted; the default's type decides string vs number (numbers: integers in [min, max]).
const secret = { secret: true, default: "" } as const;
const text = { secret: false, default: "" } as const;
export const SETTINGS = {
  claude_oauth_token: secret,
  claude_token_set_at: text,
  ntfy_url: secret,
  github_app_id: text,
  github_app_slug: text,
  github_app_private_key: secret,
  github_client_id: text,
  github_client_secret: secret,
  github_webhook_secret: secret,
  github_installation_id: text,
  github_manifest_state: text,
  github_install_state: text,
  suite_repo: { secret: false, default: "rubenvitt/iuk-suite" },
  server_repo: { secret: false, default: "rubenvitt/iuk-server" },
  automerge: { secret: false, default: "minor" },
  feature_automerge: { secret: false, default: "on" },
  feature_automerge_max_lines: { secret: false, default: 1500, min: 0, max: 10000 },
  feature_review_paths: { secret: false, default: FEATURE_REVIEW_PATHS },
  // GitHub login that gets held wish PRs assigned and a review request; empty = owner of the repo
  feature_reviewer: text,
  // personal update pushes: topic = prefix + random; the token may publish to `<prefix>*` only
  // Web Push (VAPID): generated on first use; the public key goes to browsers, the private one never leaves
  vapid_public_key: text,
  vapid_private_key: secret,
  user_ntfy_server: { secret: false, default: "https://ntfy.iuk-ue.de" },
  user_ntfy_token: secret,
  user_ntfy_prefix: { secret: false, default: "iuk-factory-" },
  request_max_questions: { secret: false, default: 3, min: 0, max: 10 },
  request_close_days: { secret: false, default: 5, min: 1, max: 90 },
  module_exclude: { secret: false, default: "alpha,beta,gamma,kioskdemo,mcp,portal" },
  quota_default: { secret: false, default: 2, min: 0, max: 100 },
  quota_global: { secret: false, default: 10, min: 0, max: 1000 },
  ops_max_per_hour: { secret: false, default: 6, min: 0, max: 60 },
  ops_timeout_min: { secret: false, default: 20, min: 1, max: 240 },
  dev_timeout_min: { secret: false, default: 60, min: 1, max: 600 },
  ops_max_turns: { secret: false, default: 40, min: 1, max: 1000 },
  dev_max_turns: { secret: false, default: 200, min: 1, max: 2000 },
  incident_window_min: { secret: false, default: 30, min: 0, max: 1440 },
  protected_paths: { secret: false, default: PROTECTED_PATHS },
  sweep_weekday: { secret: false, default: 1, min: 1, max: 7 },
  sweep_hour: { secret: false, default: 3, min: 0, max: 23 },
  reviewed_prs: { secret: false, default: "[]" },
  last_sweep_week: text,
  token_warned_month: text,
  prompt_ops: { secret: false, default: DEFAULT_PROMPT_OPS },
  prompt_feature: { secret: false, default: DEFAULT_PROMPT_FEATURE },
  prompt_update_review: { secret: false, default: DEFAULT_PROMPT_UPDATE_REVIEW },
  prompt_feature_review: { secret: false, default: DEFAULT_PROMPT_FEATURE_REVIEW },
  prompt_update_sweep: { secret: false, default: DEFAULT_PROMPT_UPDATE_SWEEP },
} as const;

export type SettingKey = keyof typeof SETTINGS;
export type SettingValue<K extends SettingKey> = (typeof SETTINGS)[K]["default"] extends number ? number : string;

function row(k: SettingKey) {
  return getDb().select().from(settings).where(eq(settings.key, k)).get();
}

function envValue(k: SettingKey): string | undefined {
  return process.env[`FACTORY_${k.toUpperCase()}`] || undefined;
}

/** Resolution order: DB value, env `FACTORY_<KEY_UPPER>`, code default. */
export function getSetting<K extends SettingKey>(k: K): SettingValue<K> {
  const r = row(k);
  const raw = r ? (r.secret ? decrypt(r.value) : r.value) : envValue(k);
  const def = SETTINGS[k].default;
  if (raw === undefined) return def as SettingValue<K>;
  if (typeof def === "number") {
    const n = Number(raw);
    if (!Number.isFinite(n)) throw new Error(`Einstellung ${k} ist keine Zahl`);
    return n as SettingValue<K>;
  }
  return raw as SettingValue<K>;
}

/** Value as stored; numeric keys must be integers within their bounds, text keys their format (user-facing errors). */
export function checkSetting(k: SettingKey, v: string | number): string {
  const def = SETTINGS[k] as { default: unknown; min?: number; max?: number };
  if (typeof def.default !== "number") return checkText(k, String(v));
  const s = String(v).trim();
  const n = Number(s);
  if (!/^-?\d+$/.test(s) || n < def.min! || n > def.max!)
    throw new Error(`Der Wert muss eine ganze Zahl von ${def.min} bis ${def.max} sein.`);
  return String(n);
}

function checkText(k: SettingKey, v: string): string {
  if (k === "protected_paths") {
    if (!v.trim()) throw new Error("Geschützte Pfade dürfen nicht leer sein.");
    if (!v.split("\n").some((l) => l.trim() === ".github/**")) throw new Error("`.github/**` muss geschützt bleiben.");
  } else if (k === "suite_repo" || k === "server_repo") {
    if (!/^[\w.-]+\/[\w.-]+$/.test(v)) throw new Error("Erwartet wird ein Repository im Format owner/name.");
  } else if (k === "automerge") {
    if (!["off", "patch", "minor"].includes(v)) throw new Error("Erlaubt sind off, patch und minor.");
  } else if (k === "feature_automerge") {
    if (!["off", "on"].includes(v)) throw new Error("Erlaubt sind off und on.");
  } else if (k.startsWith("prompt_")) {
    if (!v.trim()) throw new Error("Der Prompt darf nicht leer sein.");
  } else if ((k === "ntfy_url" || k === "user_ntfy_server") && !/^https?:\/\/\S+$/.test(v))
    throw new Error("Erwartet wird eine Adresse mit http:// oder https://.");
  else if (k === "user_ntfy_prefix" && !/^[\w-]{3,40}$/.test(v)) throw new Error("Erlaubt sind 3 bis 40 Buchstaben, Ziffern, - und _.");
  return v;
}

export function setSetting(k: SettingKey, v: string | number): void {
  const isSecret = SETTINGS[k].secret;
  const plain = checkSetting(k, v);
  const value = isSecret ? encrypt(plain) : plain;
  const updatedAt = Date.now();
  getDb()
    .insert(settings)
    .values({ key: k, value, secret: isSecret ? 1 : 0, updatedAt })
    .onConflictDoUpdate({ target: settings.key, set: { value, secret: isSecret ? 1 : 0, updatedAt } })
    .run();
}

/** Set when the DB or the environment holds a value; updatedAt only exists for DB values. */
export function isSet(k: SettingKey): { set: boolean; updatedAt?: number } {
  const r = row(k);
  if (r) return { set: true, updatedAt: r.updatedAt };
  return { set: envValue(k) !== undefined };
}
