import { desc, eq } from "drizzle-orm";
import { requireUser } from "@/auth";
import { getDb } from "@/lib/db";
import { requests } from "@/lib/db/schema";
import { listModules, moduleTitles, type Module } from "@/lib/modules";
import { globalLeft, quotaFor } from "@/lib/quota";
import { Alert, Card } from "antd";
import { EmptyState } from "@/app/_ui/EmptyState";
import { PageHeader } from "@/app/_ui/PageHeader";
import { topicUrl } from "@/lib/user-notify";
import { vapidKeys } from "@/lib/webpush";
import { Benachrichtigungen } from "./_ui/Benachrichtigungen";
import { BrowserPush } from "./_ui/BrowserPush";
import { WunschFormular } from "./_ui/WunschFormular";
import { WunschListe } from "./_ui/WunschListe";

export const dynamic = "force-dynamic";

export default async function WuenschePage() {
  const { user } = await requireUser();
  const q = quotaFor(user.id);
  const globalOut = globalLeft() <= 0;
  const rows = getDb().select().from(requests).where(eq(requests.userId, user.id)).orderBy(desc(requests.createdAt)).all();
  let modules: Module[] = [];
  let moduleError: string | undefined;
  try {
    modules = await listModules();
  } catch (err) {
    moduleError = (err as Error).message;
  }
  const titles = await moduleTitles();
  return (
    <>
      <PageHeader
        title="Meine Wünsche"
        description={
          <>
            Noch {q.left} von {q.limit} Wünschen diese Woche.
            {globalOut && " Das Wochenkontingent aller Wünsche ist aufgebraucht."}
          </>
        }
      />
      {moduleError && <Alert type="error" title={moduleError} style={{ marginBottom: 16 }} />}
      <Card title="Neuer Wunsch">
        <WunschFormular modules={modules} disabled={q.left <= 0 || globalOut || modules.length === 0} />
      </Card>
      <Card title="Benachrichtigungen" style={{ marginTop: 16 }}>
        <BrowserPush publicKey={vapidKeys().publicKey} />
        <h3 className="sub-title">ntfy-App</h3>
        <Benachrichtigungen url={user.ntfyTopic ? topicUrl(user.ntfyTopic) : null} />
      </Card>
      <h2 className="section-title">Eingereichte Wünsche</h2>
      {rows.length === 0 ? (
        <EmptyState illustration="ideas" title="Noch keine Wünsche" text="Beschreib oben, was dir in der IUK-Suite fehlt. Dein Wunsch erscheint dann hier." />
      ) : (
        <WunschListe rows={rows.map(({ id, title, module, status, prUrl, reason }) => ({ id, title, module: module && (titles[module] ?? module), status, prUrl, reason }))} />
      )}
    </>
  );
}
