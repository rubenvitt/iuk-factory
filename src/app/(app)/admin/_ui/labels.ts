// Plain data and helpers for the admin client components (no antd here, safe on both sides).

import type { StatusLabels } from "@/lib/labels";

export const KIND_LABEL: Record<string, string> = {
  ops: "Alert (Ops)",
  feature: "Feature-Wunsch",
  update_review: "Update-Review",
  update_sweep: "Update-Durchlauf",
  feature_review: "Wunsch-Prüfung",
};

export const JOB_STATUS: StatusLabels = {
  queued: { label: "Wartet", color: "default" },
  running: { label: "Läuft", color: "processing" },
  paused: { label: "Pausiert", color: "warning" },
  done: { label: "Fertig", color: "success" },
  failed: { label: "Fehlgeschlagen", color: "error" },
  cancelled: { label: "Abgebrochen", color: "default" },
};

export const INCIDENT_STATUS: StatusLabels = {
  open: { label: "Offen", color: "processing" },
  resolved: { label: "Behoben", color: "success" },
  closed: { label: "Geschlossen", color: "default" },
  escalated: { label: "Eskaliert", color: "warning" },
  escalation_failed: { label: "Eskalation fehlgeschlagen", color: "error" },
};

/** Fixed time zone, so server and browser render the same text (no hydration mismatch). */
export function fmt(ms: number | null | undefined): string {
  if (!ms) return "–";
  return new Date(ms).toLocaleString("de-DE", { timeZone: "Europe/Berlin", dateStyle: "short", timeStyle: "short" });
}
