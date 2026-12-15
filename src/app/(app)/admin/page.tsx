import { and, count, desc, eq, gt, inArray, like, max } from "drizzle-orm";
import { requireAdmin } from "@/auth";
import { getDb } from "@/lib/db";
import { incidents, jobs, requests, users } from "@/lib/db/schema";
import { getSetting, isSet } from "@/lib/settings";
import { weekKey } from "@/lib/time";
import { Illustration } from "@/app/_ui/Illustration";
import { PageHeader } from "@/app/_ui/PageHeader";
import { Overview } from "./_ui/Overview";

export const dynamic = "force-dynamic";

function loadOverview(now = Date.now()) {
  const db = getDb();
  const n = (q: { n: number } | undefined) => q?.n ?? 0;
  return {
    setup: {
      appSlug: getSetting("github_app_slug") || null,
      appCreated: isSet("github_app_id").set,
      installed: isSet("github_installation_id").set,
      claudeToken: isSet("claude_oauth_token").set,
      ntfy: isSet("ntfy_url").set,
      factoryUsers: !!db.select({ id: users.id }).from(users).where(like(users.groups, '%"factory"%')).get(),
    },
    running: db
      .select({ id: jobs.id, kind: jobs.kind, startedAt: jobs.startedAt })
      .from(jobs)
      .where(eq(jobs.status, "running"))
      .orderBy(desc(jobs.startedAt))
      .all(),
    queued: n(db.select({ n: count() }).from(jobs).where(eq(jobs.status, "queued")).get()),
    openIncidents: n(
      db.select({ n: count() }).from(incidents).where(inArray(incidents.status, ["open", "escalated", "escalation_failed"])).get(),
    ),
    subscription: {
      tokenSetAt: Number(getSetting("claude_token_set_at")) || null,
      pausedUntil: db.select({ t: max(jobs.resumeAt) }).from(jobs).where(and(eq(jobs.status, "paused"), gt(jobs.resumeAt, now))).get()?.t ?? null,
    },
    wishes: {
      used: n(db.select({ n: count() }).from(requests).where(and(eq(requests.weekKey, weekKey(new Date(now))), eq(requests.refunded, 0))).get()),
      global: getSetting("quota_global"),
    },
  };
}

export default async function AdminOverviewPage() {
  await requireAdmin();
  return (
    <>
      <PageHeader
        title="Übersicht"
        description="Was die Factory gerade tut und ob alles eingerichtet ist."
        actions={<Illustration name="monitor" size={96} className="hide-mobile" />}
      />
      <Overview {...loadOverview()} />
    </>
  );
}
