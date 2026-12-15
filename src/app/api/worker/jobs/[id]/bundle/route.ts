import { writeBundle } from "@/lib/transcripts";
import { authJob } from "@/lib/worker-auth";

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const a = authJob(req, id);
  if ("error" in a) return a.error;
  writeBundle(id, new Uint8Array(await req.arrayBuffer()));
  return new Response(null, { status: 204 });
}
