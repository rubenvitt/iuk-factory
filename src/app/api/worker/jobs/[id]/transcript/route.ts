import { heartbeat } from "@/lib/jobs";
import { appendTranscript, maxTranscriptBytes } from "@/lib/transcripts";
import { authJob } from "@/lib/worker-auth";

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const a = authJob(req, id);
  if ("error" in a) return a.error;
  const max = maxTranscriptBytes();
  if (Number(req.headers.get("content-length") ?? 0) > max) return new Response("Zu groß", { status: 413 });
  const text = await req.text();
  if (Buffer.byteLength(text) > max) return new Response("Zu groß", { status: 413 });
  appendTranscript(id, text);
  heartbeat(id);
  return new Response(null, { status: 204 });
}
