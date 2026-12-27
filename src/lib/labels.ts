// Plain data shared by client components (only antd types here, safe on both sides).

import type { BadgeProps } from "antd";

/** `color` is an antd Badge status. */
export type StatusLabels = Record<string, { label: string; color: NonNullable<BadgeProps["status"]> }>;

export const REQUEST_STATUS: StatusLabels = {
  queued: { label: "Eingereicht", color: "default" },
  building: { label: "In Arbeit", color: "processing" },
  question: { label: "Rückfrage an dich", color: "warning" },
  pr_open: { label: "Wird geprüft", color: "processing" },
  merged: { label: "Umgesetzt", color: "success" },
  declined: { label: "Nicht übernommen", color: "default" },
  unclear: { label: "Nicht umsetzbar", color: "warning" },
  failed: { label: "Fehlgeschlagen", color: "error" },
  cancelled: { label: "Abgebrochen", color: "default" },
  closed: { label: "Abgeschlossen", color: "default" },
};
