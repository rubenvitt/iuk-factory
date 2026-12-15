import { asc } from "drizzle-orm";
import { requireAdmin } from "@/auth";
import { getDb } from "@/lib/db";
import { users } from "@/lib/db/schema";
import { quotaFor } from "@/lib/quota";
import { getSetting } from "@/lib/settings";
import { PageHeader } from "@/app/_ui/PageHeader";
import { UserTable } from "./_ui/UserTable";

export const dynamic = "force-dynamic";

function loadUsers() {
  return getDb()
    .select()
    .from(users)
    .orderBy(asc(users.name))
    .all()
    .map((u) => {
      const q = quotaFor(u.id);
      return {
        id: u.id,
        name: u.name,
        email: u.email,
        groups: JSON.parse(u.groups) as string[],
        used: q.used,
        limit: q.limit,
        quotaOverride: u.quotaOverride,
        blocked: !!u.blocked,
        lastSeenAt: u.lastSeenAt,
      };
    });
}

export default async function UsersPage() {
  const { user } = await requireAdmin();
  return (
    <>
      <PageHeader
        title="Nutzer"
        description={`Wer sich angemeldet hat. Standard-Kontingent: ${getSetting("quota_default")} Wünsche je Woche, ein leeres Feld heißt Standard.`}
      />
      <UserTable rows={loadUsers()} selfId={user.id} />
    </>
  );
}
