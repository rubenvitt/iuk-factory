import { desc, eq } from "drizzle-orm";
import { Typography } from "antd";
import { requireUser } from "@/auth";
import { getDb } from "@/lib/db";
import { requests } from "@/lib/db/schema";
import { listModules } from "@/lib/modules";
import { globalLeft, quotaFor } from "@/lib/quota";
import { WunschFormular } from "./_ui/WunschFormular";
import { WunschListe } from "./_ui/WunschListe";

export const dynamic = "force-dynamic";

export default async function WuenschePage() {
  const { user } = await requireUser();
  const q = quotaFor(user.id);
  const globalOut = globalLeft() <= 0;
  const rows = getDb().select().from(requests).where(eq(requests.userId, user.id)).orderBy(desc(requests.createdAt)).all();
  let modules: string[] = [];
  let moduleError: string | undefined;
  try {
    modules = await listModules();
  } catch (err) {
    moduleError = (err as Error).message;
  }
  return (
    <>
      <Typography.Title level={3}>Wünsche</Typography.Title>
      <Typography.Paragraph>
        Noch {q.left} von {q.limit} Wünschen diese Woche.
        {globalOut && " Das Wochenkontingent aller Wünsche ist aufgebraucht."}
      </Typography.Paragraph>
      {moduleError && <Typography.Text type="danger">{moduleError}</Typography.Text>}
      <WunschFormular modules={modules} disabled={q.left <= 0 || globalOut || modules.length === 0} />
      <Typography.Title level={4} style={{ marginTop: 32 }}>Meine Wünsche</Typography.Title>
      <WunschListe rows={rows.map(({ id, title, module, status, prUrl, reason }) => ({ id, title, module, status, prUrl, reason }))} />
    </>
  );
}
