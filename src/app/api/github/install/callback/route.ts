import { requireAdmin } from "@/auth";
import { setSetting } from "@/lib/settings";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  await requireAdmin();
  const id = new URL(req.url).searchParams.get("installation_id") ?? "";
  if (!/^\d+$/.test(id)) return new Response("installation_id ungültig", { status: 400 });
  setSetting("github_installation_id", id);
  // behind the tunnel req.url carries the container host, so the public URL comes from AUTH_URL
  return Response.redirect(new URL("/admin/einstellungen", process.env.AUTH_URL ?? req.url), 302);
}
