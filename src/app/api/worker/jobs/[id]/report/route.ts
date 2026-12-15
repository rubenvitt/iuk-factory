import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { jobs } from "@/lib/db/schema";
import { authJob } from "@/lib/worker-auth";

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  // the agent's factory-report holds only the job token of this claim
  const a = authJob(req, id, { jobToken: true });
  if ("error" in a) return a.error;
  const body = await req.json().catch(() => null);
  if (!body || typeof body.outcome !== "string" || typeof body.summary !== "string")
    return new Response("outcome und summary erforderlich", { status: 400 });
  // the verdict gates auto-merge: only the CLI's three values count
  if (body.outcome === "review" && !["merge", "hold", "adjust"].includes(body.details?.verdict))
    return new Response("review braucht details.verdict: merge, hold oder adjust", { status: 400 });
  getDb()
    .update(jobs)
    .set({
      outcome: body.outcome,
      summary: body.summary,
      ...(body.details !== undefined && { result: JSON.stringify({ details: body.details }) }),
    })
    .where(eq(jobs.id, id))
    .run();
  return new Response(null, { status: 204 });
}
