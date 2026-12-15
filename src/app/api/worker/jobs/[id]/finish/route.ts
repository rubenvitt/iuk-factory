import { finish } from "@/lib/jobs";
import { authJob } from "@/lib/worker-auth";

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const a = authJob(req, id);
  if ("error" in a) return a.error;
  const b = await req.json().catch(() => null);
  if (!b || !["done", "failed", "paused"].includes(b.status)) return new Response("status ungültig", { status: 400 });
  if (b.status === "paused" && typeof b.resumeAt !== "number") return new Response("resumeAt fehlt", { status: 400 });
  const done = await finish(id, {
    status: b.status,
    resumeAt: b.resumeAt,
    costUsd: typeof b.costUsd === "number" ? b.costUsd : undefined,
    // worker-side error text becomes the summary unless a report already set one
    summary: !a.job.summary && typeof b.error === "string" ? b.error : undefined,
    outcome: !a.job.outcome && b.status === "failed" ? "error" : undefined,
  });
  if (!done) return new Response("Job läuft nicht", { status: 409 });
  return new Response(null, { status: 204 });
}
