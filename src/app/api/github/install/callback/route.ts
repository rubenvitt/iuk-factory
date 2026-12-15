import { requireAdmin } from "@/auth";
import { consumeState } from "@/lib/github/manifest";
import { setSetting } from "@/lib/settings";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  await requireAdmin();
  const q = new URL(req.url).searchParams;
  const id = q.get("installation_id") ?? "";
  if (!/^\d+$/.test(id)) return new Response("installation_id ungültig", { status: 400 });
  if (!consumeState("github_install_state", q.get("state") ?? "")) return new Response("Ungültiger oder abgelaufener state", { status: 400 });
  setSetting("github_installation_id", id);
  // behind the tunnel req.url carries the container host, so the public URL comes from AUTH_URL
  return Response.redirect(new URL("/admin/einstellungen", process.env.AUTH_URL ?? req.url), 302);
}
