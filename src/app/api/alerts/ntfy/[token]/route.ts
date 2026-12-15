import { ingestAlert, validIntakeToken } from "@/lib/alerts";
import { isSet } from "@/lib/settings";

export const dynamic = "force-dynamic";

export async function POST(req: Request, { params }: { params: Promise<{ token: string }> }) {
  if (!validIntakeToken((await params).token)) return new Response("Not found", { status: 404 });
  // Komodo and Beszel have no fallback: refuse only when nothing could ever escalate (no ntfy).
  // A dead ops worker is fine here: the queued job is failed and escalated by the scheduler after 5 min.
  if (!isSet("ntfy_url").set) return new Response("Keine Eskalations-URL (ntfy) eingerichtet", { status: 503 });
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
