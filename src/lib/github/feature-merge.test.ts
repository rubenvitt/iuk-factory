import { generateKeyPairSync, randomBytes } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { getDb, openTestDb, setDbForTests } from "@/lib/db";
import { jobs } from "@/lib/db/schema";
import { enqueue, getJob } from "@/lib/jobs";
import { setSetting } from "@/lib/settings";
import { resetTokenCache } from "./app";
import { additiveMigration, enqueueFeatureReview, featureGate, mergeReadyFeatures, onFeatureReviewFinished, type GateInput } from "./feature-merge";

const pem = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({ type: "pkcs8", format: "pem" }).toString();
const APP = "factory-app[bot]";

const pr = (over: Partial<GateInput["pr"]> = {}): GateInput["pr"] => ({
  state: "open",
  merged: false,
  title: "Filter",
  html_url: "https://github.com/o/suite/pull/7",
  additions: 40,
  deletions: 5,
  changed_files: 2,
  user: { login: APP },
  head: { sha: "abc", ref: "factory/j1" },
  ...over,
});

const f = (filename: string, patch = "+x") => ({ filename, patch });

const gate = (over: Partial<GateInput> = {}) =>
  featureGate({
    verdict: "merge",
    mode: "on",
    maxLines: 400,
    reviewGlobs: ["**/migrations/**", "src/core/**", "**/package.json"],
    appLogin: APP,
    headSha: "abc",
    pr: pr(),
    files: [
      { filename: "src/app/m/fahrzeuge/Liste.tsx", patch: "@@ -1 +1 @@\n-alt\n+<Table rowKey=\"id\" />" },
      { filename: "src/app/m/fahrzeuge/Liste.test.tsx", patch: "@@ -0,0 +1 @@\n+it(\"zeigt\")" },
    ],
    ...over,
  });

describe("featureGate", () => {
  it("lets a small reviewed factory PR through", () => expect(gate()).toBeNull());
  it.each<[string, Partial<GateInput>, RegExp]>([
    ["setting off", { mode: "off" }, /ist aus/],
    ["verdict hold", { verdict: "hold" }, /Durchsicht/],
    ["verdict adjust", { verdict: "adjust" }, /Durchsicht/],
    ["closed", { pr: pr({ state: "closed" }) }, /nicht mehr offen/],
    ["foreign author", { pr: pr({ user: { login: "someone" } }) }, /nicht von der Factory/],
    ["foreign branch", { pr: pr({ head: { sha: "abc", ref: "feature/x" } }) }, /nicht von der Factory/],
    ["new commits", { headSha: "old" }, /neue Commits/],
    ["too big", { pr: pr({ additions: 390, deletions: 20 }) }, /410 Zeilen/],
    ["file list incomplete", { pr: pr({ changed_files: 3 }) }, /Dateien/],
    ["migration", { files: [f("src/app/m/fahrzeuge/_db/migrations/0009_x.sql"), f("a.ts")] }, /migrations/],
    ["nested package.json", { files: [f("apps/x/package.json"), f("a.ts")] }, /package\.json/],
    ["case-insensitive", { files: [f("SRC/Core/registry.ts"), f("a.ts")] }, /registry/],
    ["no diff", { files: [{ filename: "logo.png" }, f("a.ts")] }, /nicht lesbar/],
    ["server action", { files: [f("a.ts", '+"use server";'), f("b.ts")] }, /Serverzugriff|Server- oder/],
    ["env", { files: [f("a.ts", "+const k = process.env.SECRET"), f("b.ts")] }, /Server- oder/],
    ["fetch", { files: [f("a.ts", "+await fetch(url)"), f("b.ts")] }, /Server- oder/],
    ["rename out of a reviewed area", { files: [{ filename: "src/utils.ts", previous_filename: "src/core/x.ts", patch: "+y" }, f("b.ts")] }, /core/],
    ["split over lines", { files: [f("a.ts", "+const k = process\n+  .env.X"), f("b.ts")] }, /Server- oder/],
    ["dynamic import", { files: [f("a.ts", '+await import("fs")'), f("b.ts")] }, /Server- oder/],
    ["server action file", { files: [{ ...f("src/app/m/x/eingabe.ts"), server: true }, f("b.ts")] }, /Server-Code/],
    ["db setup in a test is fine", { files: [f("src/x/_lib/a.test.ts", "+db.insert(t).values({}).run();"), f("b.ts")] }, /^$/],
    ["but not in app code", { files: [f("src/x/_lib/a.ts", "+db.insert(t).values({}).run();"), f("b.ts")] }, /Server- oder/],
    ["fetch in a test", { files: [f("src/x/a.test.ts", "+await fetch(u)"), f("b.ts")] }, /Server- oder/],
    ["e2e only at the top", { files: [f("src/e2e/x.ts", "+db.run()"), f("b.ts")] }, /Server- oder/],
    ["app code importing a test", { files: [f("src/x/a.ts", '+import { h } from "./a.test";'), f("b.ts")] }, /Server- oder/],
    ["side-effect import of a test", { files: [f("src/x/a.ts", '+import "./a.test";'), f("b.ts")] }, /Server- oder/],
    ["re-export of a test", { files: [f("src/x/a.ts", '+export * from "./a.spec.ts";'), f("b.ts")] }, /Server- oder/],
    ["removed fetch is fine", { files: [f("a.ts", "-await fetch(url)"), f("b.ts")] }, /^$/],
  ])("holds: %s", (_, over, why) => expect(gate(over) ?? "").toMatch(why));
});

// the shape of iuk-suite#699: a column plus the rebuilt audit update trigger
const REIFEN_SQL = [
  "@@ -0,0 +1,11 @@",
  "+-- Reifensatz: Reifengröße. Audit-Trigger von Hand nachgezogen.",
  "+ALTER TABLE `reifensatz` ADD `groesse` text DEFAULT '' NOT NULL;",
  "+--> statement-breakpoint",
  "+DROP TRIGGER audit_reifensatz_update;",
  "+--> statement-breakpoint",
  '+CREATE TRIGGER audit_reifensatz_update AFTER UPDATE ON "reifensatz"',
  '+WHEN OLD."id" IS NOT NEW."id" OR OLD."lager" IS NOT NEW."lager" OR OLD."groesse" IS NOT NEW."groesse"',
  "+BEGIN",
  "+  INSERT INTO audit_outbox (id, occurred_at, module, action, object_type, object_ref, actor, result, origin, correlation_id)",
  "+  VALUES (suite_audit_id(), suite_audit_now(), 'fahrzeuge', 'update', 'reifensatz', suite_audit_reference(NEW.id), suite_audit_actor(), 'success', 'database', suite_audit_correlation());",
  "+END;",
].join("\n");
const mig = (patch: string, status = "added") => ({ filename: "src/app/m/fahrzeuge/_db/migrations/0005_x.sql", status, patch });
const schemaAdd = { filename: "src/app/m/fahrzeuge/_db/schema.ts", patch: '@@ -1 +1,2 @@\n   lager: text("lager"),\n+  groesse: text("groesse").notNull().default(""),' };
const meta = [f("src/app/m/fahrzeuge/_db/migrations/meta/0005_snapshot.json", "+{}"), f("src/app/m/fahrzeuge/_db/migrations/meta/_journal.json", "-a\n+b")];
const dbGlobs = { reviewGlobs: ["**/migrations/**", "**/_db/**"] };
const dbPr = (files: object[]) => ({ ...dbGlobs, files: files as GateInput["files"], pr: pr({ changed_files: files.length }) });

describe("additive column changes", () => {
  it("accepts a column plus the audit trigger rebuild", () => expect(additiveMigration(mig(REIFEN_SQL))).toBe(true));
  it("accepts plain ADD COLUMN", () => expect(additiveMigration(mig("+ALTER TABLE einrichtung ADD COLUMN rechner_id TEXT;"))).toBe(true));
  it.each([
    ["an edited migration", mig(REIFEN_SQL, "modified")],
    ["a removed line", mig("-x\n+ALTER TABLE t ADD c text;")],
    ["a new table", mig("+CREATE TABLE t (id text);")],
    ["a drop column", mig("+ALTER TABLE t DROP COLUMN c;")],
    ["a chained statement", mig("+ALTER TABLE t ADD c text; DELETE FROM t;")],
    ["an update", mig("+ALTER TABLE t ADD c text;\n+UPDATE t SET c = 'x';")],
    ["a trigger for another table", mig(REIFEN_SQL.replace("ALTER TABLE `reifensatz`", "ALTER TABLE `andere`"))],
    ["a trigger with another body", mig(REIFEN_SQL.replace("INSERT INTO audit_outbox", "DELETE FROM x; INSERT INTO audit_outbox"))],
    ["a trigger without a column", mig(REIFEN_SQL.split("\n").filter((l) => !l.includes("ALTER")).join("\n"))],
  ])("rejects %s", (_, file) => expect(additiveMigration(file)).toBe(false));

  it("lets the whole column change through the gate", () =>
    expect(gate(dbPr([mig(REIFEN_SQL), schemaAdd, ...meta, f("src/app/m/fahrzeuge/Liste.tsx")]))).toBeNull());
  it("holds a schema change that removes lines", () =>
    expect(gate(dbPr([mig(REIFEN_SQL), { ...schemaAdd, patch: "-alt\n+neu" }, f("a.tsx")]))).toMatch(/schema\.ts/));
  it("holds a new table in schema.ts", () =>
    expect(gate(dbPr([mig(REIFEN_SQL), { ...schemaAdd, patch: '+export const x = sqliteTable("x", {})' }, f("a.tsx")]))).toMatch(/schema\.ts/));
  it("holds other _db files", () =>
    expect(gate(dbPr([mig(REIFEN_SQL), f("src/app/m/fahrzeuge/_db/index.ts"), f("a.tsx")]))).toMatch(/_db\/index\.ts/));
  it("holds meta files without an additive migration", () => expect(gate(dbPr([...meta, f("a.tsx")]))).toMatch(/meta/));
});

describe("Wunsch-PR-Ablauf", () => {
  let fetchMock: Mock<(url: string, init?: RequestInit) => Promise<Response>>;
  let ghPr: GateInput["pr"];
  let checks: { name: string; status: string; conclusion: string | null }[];
  let merged: string[];
  let pushes: string[];
  let handed: string[];
  let serverFile: boolean;

  beforeEach(() => {
    process.env.FACTORY_SECRET_KEY = randomBytes(32).toString("base64");
    setDbForTests(openTestDb());
    resetTokenCache();
    setSetting("github_app_id", "1");
    setSetting("github_app_slug", "factory-app");
    setSetting("github_app_private_key", pem);
    setSetting("github_installation_id", "9");
    setSetting("suite_repo", "o/suite");
    setSetting("ntfy_url", "https://ntfy.example/t");
    ghPr = pr();
    checks = [{ name: "test", status: "completed", conclusion: "success" }];
    merged = [];
    pushes = [];
    handed = [];
    serverFile = false;
    fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith("/access_tokens"))
        return Response.json({ token: "ghs_x", expires_at: new Date(Date.now() + 3_600_000).toISOString() }, { status: 201 });
      if (url.startsWith("https://ntfy.example/")) {
        pushes.push(String(init?.body));
        return new Response(null, { status: 200 });
      }
      if (/\/7\/(assignees|requested_reviewers|comments)$/.test(url) && init?.method === "POST") {
        handed.push(`${url.split("/").pop()} ${String(init.body)}`);
        return Response.json({}, { status: 201 });
      }
      if (url.endsWith("/pulls/7")) return Response.json(ghPr);
      if (url.includes("/pulls/7/files")) return Response.json([f("src/a.tsx"), f("src/a.test.tsx")]);
      if (url.includes("/contents/src/a.tsx?ref=abc")) return Response.json({ content: Buffer.from(serverFile ? '"use server";\n' : '"use client";\n').toString("base64") });
      if (url.includes("/contents/src/a.test.tsx?ref=abc")) return Response.json({ content: Buffer.from("it()").toString("base64") });
      if (url.includes("/commits/abc/check-runs")) return Response.json({ check_runs: checks });
      if (url.endsWith("/pulls/7/merge") && init?.method === "PUT") {
        merged.push(JSON.parse(String(init.body)).sha);
        return Response.json({ merged: true });
      }
      return new Response("unerwartet", { status: 500 });
    });
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    setDbForTests(undefined);
  });

  function featureJob() {
    const job = enqueue("feature", {}, { requestId: "r1" });
    const result = JSON.stringify({ prUrl: ghPr.html_url, number: 7, headSha: "abc", details: { prTitle: "Filter" } });
    return { ...job, status: "done" as const, outcome: "pr_opened", result };
  }

  async function reviewed(verdict: string) {
    await enqueueFeatureReview(featureJob());
    const review = getDb().select().from(jobs).all().find((j) => j.kind === "feature_review")!;
    const done = { ...review, status: "done" as const, outcome: "review", summary: "ok", result: JSON.stringify({ details: { verdict } }), finishedAt: Date.now() };
    await onFeatureReviewFinished(done);
    getDb().update(jobs).set({ status: "done", outcome: done.outcome, summary: done.summary, result: done.result, finishedAt: done.finishedAt }).run();
    return getJob(review.id)!;
  }

  it("queues exactly one review per wish", async () => {
    await enqueueFeatureReview(featureJob());
    await enqueueFeatureReview(featureJob());
    const reviews = getDb().select().from(jobs).all().filter((j) => j.kind === "feature_review");
    expect(reviews).toHaveLength(1);
    expect(JSON.parse(reviews[0].payload)).toMatchObject({ repo: "o/suite", number: 7, headSha: "abc" });
  });

  it("merges after green CI, at the reviewed head", async () => {
    const job = await reviewed("merge");
    expect(JSON.parse(job.result!).merge).toBe("pending");
    expect(pushes).toEqual([]);
    await mergeReadyFeatures();
    expect(merged).toEqual(["abc"]);
    expect(JSON.parse(getJob(job.id)!.result!).merge).toBe("merged");
  });

  it("holds when auto-merge was switched off while CI ran", async () => {
    const job = await reviewed("merge");
    setSetting("feature_automerge", "off");
    await mergeReadyFeatures();
    expect(merged).toEqual([]);
    expect(JSON.parse(getJob(job.id)!.result!).merge).toBe("held");
    expect(pushes[0]).toMatch(/ist aus/);
  });

  it("holds a change to an existing server-action file", async () => {
    serverFile = true;
    const job = await reviewed("merge");
    expect(JSON.parse(job.result!).merge).toBe("held");
    expect(pushes[0]).toMatch(/Server-Code \(src\/a\.tsx\)/);
  });

  it("waits while CI runs", async () => {
    checks = [{ name: "test", status: "in_progress", conclusion: null }];
    await reviewed("merge");
    await mergeReadyFeatures();
    expect(merged).toEqual([]);
  });

  it("asks the admin on red CI", async () => {
    checks = [{ name: "test", status: "completed", conclusion: "failure" }];
    const job = await reviewed("merge");
    await mergeReadyFeatures();
    expect(merged).toEqual([]);
    expect(JSON.parse(getJob(job.id)!.result!).merge).toBe("held");
    expect(pushes[0]).toMatch(/CI ist rot \(test\)/);
  });

  it("asks the admin when the reviewer holds", async () => {
    const job = await reviewed("hold");
    expect(JSON.parse(job.result!).merge).toBe("held");
    expect(pushes[0]).toMatch(/Durchsicht/);
    await mergeReadyFeatures();
    expect(merged).toEqual([]);
  });

  it("assigns a held PR to the repo owner and requests their review", async () => {
    await reviewed("hold");
    expect(handed).toEqual([
      'assignees {"assignees":["o"]}',
      'requested_reviewers {"reviewers":["o"]}',
      expect.stringMatching(/^comments .*Kein Auto-Merge: Der Prüf-Agent empfiehlt eine Durchsicht/),
    ]);
  });

  it("hands a held PR to the configured reviewer and still pushes when GitHub refuses", async () => {
    setSetting("feature_reviewer", "admin-login");
    const base = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) =>
      url.endsWith("/requested_reviewers") ? new Response("Review cannot be requested from pull request author.", { status: 422 }) : base(url, init),
    );
    vi.spyOn(console, "error").mockImplementation(() => {});
    await reviewed("hold");
    expect(handed[0]).toBe('assignees {"assignees":["admin-login"]}');
    expect(handed.some((h) => h.startsWith("requested_reviewers"))).toBe(false);
    expect(pushes[0]).toMatch(/Durchsicht/);
  });
});
