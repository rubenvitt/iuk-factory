"use server";

import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/auth";
import { startManifestFlow } from "@/lib/github/manifest";
import { checkSetting, getSetting, isSet, setSetting, SETTINGS, type SettingKey } from "@/lib/settings";

export type ActionResult = { ok: true } | { ok: false; error: string };

type Field = "secret" | "number" | "text" | "textarea" | "select";
type Option = { value: string; label: string };
type Def = { key: SettingKey; label: string; field: Field; editable?: boolean; hidden?: boolean; options?: Option[] };

const GROUPS: { title: string; items: Def[] }[] = [
  {
    title: "Zugänge",
    items: [
      { key: "claude_oauth_token", label: "Claude-Token", field: "secret", editable: true },
      { key: "ntfy_url", label: "ntfy-Adresse für Eskalationen", field: "secret", editable: true },
      { key: "suite_repo", label: "Repository iuk-suite", field: "text", editable: true },
      { key: "server_repo", label: "Repository iuk-server", field: "text", editable: true },
      {
        key: "automerge",
        label: "Auto-Merge für Dependabot-PRs",
        field: "select",
        editable: true,
        options: [
          { value: "off", label: "Aus" },
          { value: "patch", label: "Nur Patch-Updates" },
          { value: "minor", label: "Patch- und Minor-Updates" },
        ],
      },
      {
        key: "feature_automerge",
        label: "Auto-Merge für Wunsch-PRs (nach Freigabe durch den Prüf-Agenten)",
        field: "select",
        editable: true,
        options: [
          { value: "off", label: "Aus, alle Wunsch-PRs an mich" },
          { value: "on", label: "An, geprüfte Änderungen bis zur Zeilengrenze mergen" },
        ],
      },
      { key: "feature_automerge_max_lines", label: "Wunsch-PRs: höchstens so viele geänderte Zeilen", field: "number", editable: true },
      { key: "user_ntfy_server", label: "ntfy-Server für Nachrichten an Nutzer", field: "text", editable: true },
      { key: "user_ntfy_token", label: "ntfy-Token (darf in die Themen mit dem Präfix schreiben)", field: "secret", editable: true },
      { key: "user_ntfy_prefix", label: "Präfix der Nutzer-Themen", field: "text", editable: true },
      { key: "module_exclude", label: "Ausgeblendete Module (Kürzel, kommagetrennt)", field: "text", editable: true },
    ],
  },
  {
    title: "Kontingente",
    items: [
      { key: "quota_default", label: "Kontingent je Nutzer und Woche", field: "number", editable: true },
      { key: "quota_global", label: "Kontingent aller Nutzer je Woche", field: "number", editable: true },
      { key: "request_max_questions", label: "Rückfragen je Wunsch höchstens", field: "number", editable: true },
      { key: "request_close_days", label: "Wünsche ohne Reaktion schließen nach (Tagen)", field: "number", editable: true },
    ],
  },
  {
    title: "Limits",
    items: [
      { key: "ops_max_per_hour", label: "Ops-Jobs je Stunde", field: "number", editable: true },
      { key: "ops_timeout_min", label: "Ops-Timeout (Minuten)", field: "number", editable: true },
      { key: "dev_timeout_min", label: "Dev-Timeout (Minuten)", field: "number", editable: true },
      { key: "ops_max_turns", label: "Ops: maximale Züge", field: "number", editable: true },
      { key: "dev_max_turns", label: "Dev: maximale Züge", field: "number", editable: true },
      { key: "incident_window_min", label: "Vorfälle bündeln innerhalb von (Minuten)", field: "number", editable: true },
    ],
  },
  {
    title: "Zeitplan",
    items: [
      { key: "sweep_weekday", label: "Update-Durchlauf: Wochentag (1 = Montag … 7 = Sonntag)", field: "number", editable: true },
      { key: "sweep_hour", label: "Update-Durchlauf: Stunde (Europe/Berlin)", field: "number", editable: true },
    ],
  },
  {
    title: "Geschützte Pfade",
    items: [
      { key: "protected_paths", label: "Ein Glob je Zeile", field: "textarea", editable: true },
      { key: "feature_review_paths", label: "Wunsch-PRs mit diesen Pfaden immer an mich (ein Glob je Zeile)", field: "textarea", editable: true },
      { key: "feature_reviewer", label: "GitHub-Konto für Review-Anfragen (leer = Besitzer des Repos)", field: "text", editable: true },
    ],
  },
  {
    title: "Prompts",
    items: [
      { key: "prompt_ops", label: "Alerts (Ops)", field: "textarea", editable: true },
      { key: "prompt_feature", label: "Feature-Wünsche", field: "textarea", editable: true },
      { key: "prompt_update_review", label: "Update-Review (Dependabot)", field: "textarea", editable: true },
      { key: "prompt_update_sweep", label: "Update-Durchlauf", field: "textarea", editable: true },
      { key: "prompt_feature_review", label: "Wunsch-Prüfung", field: "textarea", editable: true },
    ],
  },
  {
    title: "GitHub",
    items: [
      { key: "github_app_slug", label: "App-Slug", field: "text" },
      { key: "github_app_id", label: "App-ID", field: "text" },
      { key: "github_installation_id", label: "Installations-ID", field: "text" },
      { key: "github_client_id", label: "Client-ID", field: "text" },
      { key: "github_app_private_key", label: "Private Key", field: "secret" },
      { key: "github_client_secret", label: "Client-Secret", field: "secret" },
      { key: "github_webhook_secret", label: "Webhook-Secret", field: "secret" },
    ],
  },
  {
    title: "Intern",
    items: [
      { key: "claude_token_set_at", label: "Claude-Token gesetzt am (ms)", field: "text" },
      { key: "token_warned_month", label: "Letzte Ablaufwarnung", field: "text" },
      { key: "last_sweep_week", label: "Letzter Update-Durchlauf (Woche)", field: "text" },
      { key: "reviewed_prs", label: "Geprüfte Dependabot-PRs", field: "textarea" },
      { key: "github_manifest_state", label: "state App-Anlage", field: "text", hidden: true },
      { key: "github_install_state", label: "state Installation", field: "text", hidden: true },
      { key: "vapid_public_key", label: "Web Push: öffentlicher Schlüssel", field: "text", hidden: true },
      { key: "vapid_private_key", label: "Web Push: privater Schlüssel", field: "secret", hidden: true },
    ],
  },
];

const DEFS = new Map(GROUPS.flatMap((g) => g.items.map((d) => [d.key as string, d])));

export type SettingItem = {
  key: SettingKey;
  label: string;
  field: Field;
  editable: boolean;
  options?: Option[];
  set: boolean;
  updatedAt?: number;
  value?: string; // never for secrets or hidden keys
};
export type SettingsView = { groups: { title: string; items: SettingItem[] }[] };

export async function loadSettings(): Promise<SettingsView> {
  await requireAdmin();
  return {
    groups: GROUPS.map((g) => ({
      title: g.title,
      items: g.items.map((d) => {
        const { set, updatedAt } = isSet(d.key);
        const masked = d.field === "secret" || d.hidden || SETTINGS[d.key].secret;
        return {
          key: d.key,
          label: d.label,
          field: d.field,
          editable: !!d.editable,
          ...(d.options && { options: d.options }),
          set,
          updatedAt,
          ...(!masked && { value: String(getSetting(d.key)) }),
        };
      }),
    })),
  };
}

/** Saves editable keys; empty secret fields keep the stored value. Validates everything before writing. */
export async function saveSettings(values: Record<string, string>): Promise<ActionResult> {
  await requireAdmin();
  const writes: [SettingKey, string][] = [];
  for (const [key, raw] of Object.entries(values)) {
    const def = DEFS.get(key);
    if (!def?.editable) return { ok: false, error: `Die Einstellung „${key}“ ist nicht änderbar.` };
    const value = def.field === "secret" ? String(raw ?? "").trim() : String(raw ?? "");
    if (def.field === "secret" && !value) continue;
    try {
      writes.push([def.key, checkSetting(def.key, value)]);
    } catch (err) {
      return { ok: false, error: `${def.label}: ${(err as Error).message}` };
    }
  }
  for (const [key, value] of writes) {
    setSetting(key, value);
    // the scheduler's expiry warning reads this as epoch ms
    if (key === "claude_oauth_token") setSetting("claude_token_set_at", String(Date.now()));
  }
  revalidatePath("/admin", "layout");
  return { ok: true };
}

/** Manifest form data for „GitHub-App anlegen“; called on click, because every call rotates the single-use state. */
export async function startGithubApp(): Promise<{ ok: true; action: string; manifest: string } | { ok: false; error: string }> {
  await requireAdmin();
  try {
    return { ok: true, ...startManifestFlow() };
  } catch (err) {
    return { ok: false, error: (err as Error).message };
  }
}
