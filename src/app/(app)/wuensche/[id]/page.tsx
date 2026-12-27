import Link from "next/link";
import { notFound } from "next/navigation";
import { eq } from "drizzle-orm";
import { requireUser } from "@/auth";
import { getDb } from "@/lib/db";
import { requests } from "@/lib/db/schema";
import { REQUEST_STATUS } from "@/lib/labels";
import { moduleTitles } from "@/lib/modules";
import { CLOSABLE, messagesOf } from "@/lib/requests";
import { getSetting } from "@/lib/settings";
import { Card } from "antd";
import { PageHeader } from "@/app/_ui/PageHeader";
import { StatusBadge } from "@/app/_ui/StatusBadge";
import { WunschAktionen } from "./_ui/WunschAktionen";

export const dynamic = "force-dynamic";

const berlin = (ms: number) => new Date(ms).toLocaleString("de-DE", { timeZone: "Europe/Berlin", dateStyle: "medium", timeStyle: "short" });

export default async function WunschPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { user } = await requireUser();
  const req = getDb().select().from(requests).where(eq(requests.id, id)).get();
  // ownership from the database, never from the URL alone
  if (!req || req.userId !== user.id) notFound();
  const messages = messagesOf(req.id);
  const moduleTitle = req.module ? ((await moduleTitles())[req.module] ?? req.module) : null;
  const canAnswer = req.status === "question";
  const canClose = (CLOSABLE as readonly string[]).includes(req.status);
  const autoClose = req.status === "question" || req.status === "merged";

  return (
    <>
      <PageHeader
        title={req.title}
        description={
          <>
            <StatusBadge labels={REQUEST_STATUS} value={req.status} />
            {moduleTitle && <> · {moduleTitle}</>} · eingereicht am {berlin(req.createdAt)}
          </>
        }
        actions={<Link href="/wuensche">Alle Wünsche</Link>}
      />
      <Card title="Dein Wunsch">
        <p style={{ whiteSpace: "pre-wrap", margin: 0 }}>{req.description}</p>
      </Card>
      {messages.length > 0 && (
        <>
          <h2 className="section-title">Rückfragen</h2>
          <ol className="wish-talk">
            {messages.map((m) => (
              <li key={m.id} className={m.author === "agent" ? "wish-talk-agent" : "wish-talk-user"}>
                <span className="wish-talk-who">{m.author === "agent" ? "Rückfrage" : "Deine Antwort"} · {berlin(m.createdAt)}</span>
                <p>{m.body}</p>
              </li>
            ))}
          </ol>
        </>
      )}
      {(req.reason || req.prUrl) && (
        <Card style={{ marginTop: 16 }}>
          {req.reason && <p style={{ whiteSpace: "pre-wrap" }}>{req.reason}</p>}
          {req.prUrl && (
            <a href={req.prUrl} target="_blank" rel="noreferrer">
              Änderung auf GitHub ansehen
            </a>
          )}
        </Card>
      )}
      {(canAnswer || canClose) && (
        <Card style={{ marginTop: 16 }}>
          <WunschAktionen id={req.id} canAnswer={canAnswer} canClose={canClose} />
          {autoClose && (
            <p className="muted" style={{ marginTop: 12, marginBottom: 0 }}>
              Ohne Reaktion schließt sich der Wunsch nach {getSetting("request_close_days")} Tagen.
            </p>
          )}
        </Card>
      )}
    </>
  );
}
