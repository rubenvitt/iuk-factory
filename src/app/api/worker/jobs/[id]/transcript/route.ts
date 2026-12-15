import { heartbeat } from "@/lib/jobs";
import { appendTranscript } from "@/lib/transcripts";
import { authJob } from "@/lib/worker-auth";

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const a = authJob(req, id);
  if ("error" in a) return a.error;
  appendTranscript(id, await req.text());
  heartbeat(id);
  return new Response(null, { status: 204 });
}
