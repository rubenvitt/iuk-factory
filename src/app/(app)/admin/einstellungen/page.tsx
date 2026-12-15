import { requireAdmin } from "@/auth";
import { getSetting } from "@/lib/settings";
import { loadSettings } from "./actions";
import { PageHeader } from "@/app/_ui/PageHeader";
import { SettingsForm } from "./_ui/SettingsForm";

export const dynamic = "force-dynamic";

export default async function SettingsPage() {
  await requireAdmin();
  return (
    <>
      <PageHeader title="Einstellungen" description="Zugänge, Kontingente und Vorgaben für die Agenten." />
      <SettingsForm
        view={await loadSettings()}
        github={{ slug: getSetting("github_app_slug") || null, installationId: getSetting("github_installation_id") || null }}
      />
    </>
  );
}
