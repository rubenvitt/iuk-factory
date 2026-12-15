import { eq } from "drizzle-orm";
import { decrypt, encrypt } from "./crypto";
import { getDb } from "./db";
import { settings } from "./db/schema";
import {
  DEFAULT_PROMPT_FEATURE,
  DEFAULT_PROMPT_OPS,
  DEFAULT_PROMPT_UPDATE_REVIEW,
  DEFAULT_PROMPT_UPDATE_SWEEP,
} from "./prompts";

const PROTECTED_PATHS = [
  ".github/**",
  "**/.env*",
  "**/*retention*",
  "**/*retention*/**",
  "compose.yaml",
  "Dockerfile",
  "clamd.files.conf",
  "apps/**",
].join("\n");

// secret = stored AES-256-GCM encrypted; the default's type decides string vs number.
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
  quota_default: { secret: false, default: 2 },
  quota_global: { secret: false, default: 10 },
  ops_max_per_hour: { secret: false, default: 6 },
  ops_timeout_min: { secret: false, default: 20 },
  dev_timeout_min: { secret: false, default: 60 },
  ops_max_turns: { secret: false, default: 40 },
  dev_max_turns: { secret: false, default: 200 },
  incident_window_min: { secret: false, default: 30 },
  protected_paths: { secret: false, default: PROTECTED_PATHS },
  sweep_weekday: { secret: false, default: 1 },
  sweep_hour: { secret: false, default: 3 },
  reviewed_prs: { secret: false, default: "[]" },
  last_sweep_week: text,
  token_warned_month: text,
  prompt_ops: { secret: false, default: DEFAULT_PROMPT_OPS },
  prompt_feature: { secret: false, default: DEFAULT_PROMPT_FEATURE },
  prompt_update_review: { secret: false, default: DEFAULT_PROMPT_UPDATE_REVIEW },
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

export function setSetting(k: SettingKey, v: string | number): void {
  const isSecret = SETTINGS[k].secret;
  const value = isSecret ? encrypt(String(v)) : String(v);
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
