import { markPolled } from "@/lib/health";
import { claimWithWait } from "@/lib/jobs";
import { renderJob } from "@/lib/render-job";
import { getSetting } from "@/lib/settings";
import { workerRole } from "@/lib/worker-auth";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const role = workerRole(req);
  if (!role) return new Response("Unauthorized", { status: 401 });
  const wanted = new URL(req.url).searchParams.get("role");
  if (wanted !== role) return new Response("Forbidden", { status: 403 });
  markPolled(role);
  if (!getSetting("claude_oauth_token")) return new Response(null, { status: 204 });
  const timeout = Number(process.env.FACTORY_POLL_TIMEOUT_MS ?? 25_000);
  const job = await claimWithWait(role, timeout, Math.min(1_000, timeout), req.signal);
  if (!job) return new Response(null, { status: 204 });
  return Response.json({ job: await renderJob(job, job.token) });
}
