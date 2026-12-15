import { desc, eq } from "drizzle-orm";
import { requireUser } from "@/auth";
import { getDb } from "@/lib/db";
import { requests } from "@/lib/db/schema";
import { listModules, moduleTitles, type Module } from "@/lib/modules";
import { globalLeft, quotaFor } from "@/lib/quota";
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
      <h2>Wünsche</h2>
      <p>
        Noch {q.left} von {q.limit} Wünschen diese Woche.
        {globalOut && " Das Wochenkontingent aller Wünsche ist aufgebraucht."}
      </p>
      {moduleError && <p style={{ color: "#cf1322" }}>{moduleError}</p>}
      <WunschFormular modules={modules} disabled={q.left <= 0 || globalOut || modules.length === 0} />
      <h3 style={{ marginTop: 32 }}>Meine Wünsche</h3>
      <WunschListe rows={rows.map(({ id, title, module, status, prUrl, reason }) => ({ id, title, module: module && (titles[module] ?? module), status, prUrl, reason }))} />
    </>
  );
}
