import { ingestAlert, validIntakeToken, type AlertInput } from "@/lib/alerts";
import { readinessProblems } from "@/lib/health";

export const dynamic = "force-dynamic";

const MAX_BODY = 20_000;

async function parse(req: Request): Promise<AlertInput | null> {
  if (req.headers.get("content-type")?.includes("application/json")) {
    const j = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    if (!j || typeof j.source !== "string" || !j.source || typeof j.body !== "string" || !j.body) return null;
    return { source: j.source.slice(0, 100), title: typeof j.title === "string" ? j.title.slice(0, 200) : undefined, body: j.body.slice(0, MAX_BODY) };
  }
  const source = req.headers.get("x-source");
  const body = (await req.text()).slice(0, MAX_BODY);
  if (!source || !body) return null;
  return { source: source.slice(0, 100), title: req.headers.get("x-title") ?? undefined, body };
}

export async function POST(req: Request) {
  const m = /^Bearer (.+)$/.exec(req.headers.get("authorization") ?? "");
  if (!m || !validIntakeToken(m[1])) return new Response("Unauthorized", { status: 401 });
  // not ready (no ntfy, dead ops worker): ntfy-send then pushes the alert directly
  const problems = readinessProblems();
  if (problems.length) return new Response(problems.join("; "), { status: 503 });
  const input = await parse(req);
  if (!input) return new Response("Ungültige Anfrage", { status: 400 });
  try {
    // on 502 ntfy-send pushes the alert directly
    return Response.json(await ingestAlert(input, Date.now(), { senderFallsBack: true }), { status: 202 });
  } catch (err) {
    console.error("Alert-Eskalation fehlgeschlagen", err);
    return new Response("Eskalation fehlgeschlagen", { status: 502 });
  }
}
