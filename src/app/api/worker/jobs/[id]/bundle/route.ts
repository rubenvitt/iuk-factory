import { maxBundleBytes, writeBundle } from "@/lib/transcripts";
import { authJob } from "@/lib/worker-auth";

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const a = authJob(req, id);
  if ("error" in a) return a.error;
  const max = maxBundleBytes();
  if (Number(req.headers.get("content-length") ?? 0) > max) return new Response("Zu groß", { status: 413 });
  if (!(await writeBundle(id, req.body, max))) return new Response("Zu groß", { status: 413 });
  return new Response(null, { status: 204 });
}
