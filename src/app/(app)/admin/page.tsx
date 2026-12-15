import { requireAdmin } from "@/auth";

// Placeholder, replaced by the dashboard task.
export default async function AdminPlaceholder() {
  await requireAdmin();
  return <p>Übersicht folgt.</p>;
}
