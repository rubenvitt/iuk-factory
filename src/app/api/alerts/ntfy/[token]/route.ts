import { ingestAlert, validIntakeToken } from "@/lib/alerts";
import { readinessProblems } from "@/lib/health";

export const dynamic = "force-dynamic";

export async function POST(req: Request, { params }: { params: Promise<{ token: string }> }) {
  if (!validIntakeToken((await params).token)) return new Response("Not found", { status: 404 });
  // not ready (no ntfy, dead ops worker): ntfy-send then pushes the alert directly
  const problems = readinessProblems();
  if (problems.length) return new Response(problems.join("; "), { status: 503 });
  let body = (await req.text()).slice(0, 20_000);
  if (!body) return new Response("Ungültige Anfrage", { status: 400 });
  const tags = req.headers.get("tags");
  if (tags) body += `\nTags: ${tags}`;
  const title = req.headers.get("title") ?? req.headers.get("x-title") ?? undefined;
  try {
    return Response.json(await ingestAlert({ source: "ntfy", title, body }), { status: 202 });
  } catch (err) {
    console.error("Alert-Eskalation fehlgeschlagen", err);
    return new Response("Eskalation fehlgeschlagen", { status: 502 });
  }
}
