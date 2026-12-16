import { index, integer, real, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const JOB_KINDS = ["ops", "feature", "update_review", "update_sweep", "feature_review"] as const;
export const JOB_STATUSES = ["queued", "running", "paused", "done", "failed", "cancelled"] as const;

export const users = sqliteTable("users", {
  id: text("id").primaryKey(), // OIDC sub
  email: text("email").notNull(),
  name: text("name").notNull(),
  groups: text("groups").notNull().default("[]"), // JSON
  quotaOverride: integer("quota_override"),
  blocked: integer("blocked").notNull().default(0),
  lastSeenAt: integer("last_seen_at"),
});

export const settings = sqliteTable("settings", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
  secret: integer("secret").notNull().default(0),
  updatedAt: integer("updated_at").notNull(),
});

export const jobs = sqliteTable(
  "jobs",
  {
    id: text("id").primaryKey(),
    kind: text("kind", { enum: JOB_KINDS }).notNull(),
    role: text("role", { enum: ["ops", "dev"] }).notNull(),
    status: text("status", { enum: JOB_STATUSES }).notNull().default("queued"),
    outcome: text("outcome"),
    summary: text("summary"),
    payload: text("payload").notNull().default("{}"), // JSON
    result: text("result"), // JSON
    resumeAt: integer("resume_at"),
    pauseCount: integer("pause_count").notNull().default(0),
    heartbeatAt: integer("heartbeat_at"),
    createdAt: integer("created_at").notNull(),
    startedAt: integer("started_at"),
    finishedAt: integer("finished_at"),
    costUsd: real("cost_usd"),
    incidentId: text("incident_id"),
    requestId: text("request_id"),
    // sha256 of the per-claim token the agent reports with; the token itself only goes to the worker
    jobTokenHash: text("job_token_hash"),
    // 0 while the finish hooks of a terminal job have not completed (replayed by the scheduler)
    finalized: integer("finalized").notNull().default(0),
  },
  (t) => [index("jobs_status_role_idx").on(t.status, t.role)],
);

export const incidents = sqliteTable(
  "incidents",
  {
    id: text("id").primaryKey(),
    fingerprint: text("fingerprint").notNull(),
    source: text("source").notNull(),
    title: text("title").notNull(),
    status: text("status", { enum: ["open", "resolved", "escalated", "escalation_failed", "closed"] }).notNull().default("open"),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
    lastJobAt: integer("last_job_at"),
    note: text("note"),
  },
  (t) => [index("incidents_fingerprint_idx").on(t.fingerprint)],
);

export const alerts = sqliteTable("alerts", {
  id: text("id").primaryKey(),
  incidentId: text("incident_id").notNull(),
  source: text("source").notNull(),
  title: text("title").notNull(),
  body: text("body").notNull(),
  receivedAt: integer("received_at").notNull(),
});

export const requests = sqliteTable(
  "requests",
  {
    id: text("id").primaryKey(),
    userId: text("user_id").notNull(),
    title: text("title").notNull(),
    description: text("description").notNull(),
    module: text("module"),
    status: text("status", { enum: ["queued", "building", "pr_open", "unclear", "failed", "cancelled"] }).notNull().default("queued"),
    reason: text("reason"),
    prUrl: text("pr_url"),
    refunded: integer("refunded").notNull().default(0),
    createdAt: integer("created_at").notNull(),
    weekKey: text("week_key").notNull(),
  },
  (t) => [index("requests_user_week_idx").on(t.userId, t.weekKey)],
);

export const actionsLog = sqliteTable("actions_log", {
  id: text("id").primaryKey(),
  jobId: text("job_id").notNull(),
  action: text("action").notNull(),
  args: text("args").notNull(),
  exitCode: integer("exit_code"),
  at: integer("at").notNull(),
});
