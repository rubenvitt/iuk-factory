import { and, desc, eq, inArray } from "drizzle-orm";
import { requireAdmin } from "@/auth";
import { getDb } from "@/lib/db";
import { jobs, requests, users } from "@/lib/db/schema";
import { moduleTitles } from "@/lib/modules";
import { PageHeader } from "@/app/_ui/PageHeader";
import { WishTable } from "./_ui/WishTable";

export const dynamic = "force-dynamic";

// shortcut: newest 500 requests; add paging once that is too few
const LIMIT = 500;

function loadWishes(titles: Record<string, string>) {
  const db = getDb();
  const rows = db
    .select({
      id: requests.id,
      title: requests.title,
      module: requests.module,
      status: requests.status,
      prUrl: requests.prUrl,
      reason: requests.reason,
      refunded: requests.refunded,
      createdAt: requests.createdAt,
      userName: users.name,
      userEmail: users.email,
    })
    .from(requests)
    .leftJoin(users, eq(users.id, requests.userId))
    .orderBy(desc(requests.createdAt))
    .limit(LIMIT)
    .all();
  const jobOf = new Map(
    db
      .select({ id: jobs.id, requestId: jobs.requestId })
      .from(jobs)
      .where(and(eq(jobs.kind, "feature"), inArray(jobs.requestId, rows.map((r) => r.id))))
      .all()
      .map((j) => [j.requestId, j.id]),
  );
  return rows.map((r) => ({ ...r, module: r.module && (titles[r.module] ?? r.module), jobId: jobOf.get(r.id) ?? null }));
}

export default async function AdminWishesPage() {
  await requireAdmin();
  return (
    <>
      <PageHeader title="Alle Wünsche" description="Was eingereicht wurde und was daraus geworden ist." />
      <WishTable rows={loadWishes(await moduleTitles())} />
    </>
  );
}
