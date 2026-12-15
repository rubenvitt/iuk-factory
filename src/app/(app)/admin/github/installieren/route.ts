import { requireAdmin } from "@/auth";
import { installUrl } from "@/lib/github/manifest";
import { getSetting } from "@/lib/settings";

export const dynamic = "force-dynamic";

// Only on click: installUrl() rotates the single-use install state, so it is never rendered into a page.
export async function GET(req: Request) {
  await requireAdmin();
  const slug = getSetting("github_app_slug");
  if (!slug) return Response.redirect(new URL("/admin", process.env.AUTH_URL ?? req.url), 302);
  return Response.redirect(installUrl(slug), 302);
}
