import { requireAdmin } from "@/auth";
import { completeManifest, installUrl, ManifestStateError } from "@/lib/github/manifest";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  await requireAdmin();
  const q = new URL(req.url).searchParams;
  const code = q.get("code");
  if (!code) return new Response("code fehlt", { status: 400 });
  try {
    const slug = await completeManifest(code, q.get("state") ?? "");
    return Response.redirect(installUrl(slug), 302);
  } catch (e) {
    if (e instanceof ManifestStateError) return new Response(e.message, { status: 400 });
    return new Response((e as Error).message, { status: 502 });
  }
}
