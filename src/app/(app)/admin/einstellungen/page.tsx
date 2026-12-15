import { requireAdmin } from "@/auth";
import { getSetting } from "@/lib/settings";
import { loadSettings } from "./actions";
import { SettingsForm } from "./_ui/SettingsForm";

export const dynamic = "force-dynamic";

export default async function SettingsPage() {
  await requireAdmin();
  return (
    <>
      <h2>Einstellungen</h2>
      <SettingsForm
        view={await loadSettings()}
        github={{ slug: getSetting("github_app_slug") || null, installationId: getSetting("github_installation_id") || null }}
      />
    </>
  );
}
