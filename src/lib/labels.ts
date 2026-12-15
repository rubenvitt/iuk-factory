// Plain data shared by client components (no antd here, safe on both sides).

export const REQUEST_STATUS: Record<string, { label: string; color: string }> = {
  queued: { label: "Eingereicht", color: "default" },
  building: { label: "In Arbeit", color: "processing" },
  pr_open: { label: "PR offen", color: "success" },
  unclear: { label: "Rückfrage nötig", color: "warning" },
  failed: { label: "Fehlgeschlagen", color: "error" },
  cancelled: { label: "Abgebrochen", color: "default" },
};
