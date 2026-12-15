import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { getDb, openTestDb, setDbForTests } from "./db";
import { alerts, incidents, jobs } from "./db/schema";
import { enqueue, finish, claimNext, registerFinishHook, resetHooksForTests } from "./jobs";
import { fingerprint, ingestAlert, isRecovery, onOpsFinished, retryFailedEscalations } from "./alerts";
import { POST as ingestRoute } from "@/app/api/alerts/ingest/route";
import { POST as ntfyRoute } from "@/app/api/alerts/ntfy/[token]/route";

const T0 = Date.now();
let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  setDbForTests(openTestDb());
  vi.stubEnv("FACTORY_NTFY_URL", "https://ntfy.test/topic");
  vi.stubEnv("FACTORY_CLAUDE_OAUTH_TOKEN", "tok");
  vi.stubEnv("FACTORY_INTAKE_TOKEN", "secret");
  fetchMock = vi.fn().mockResolvedValue(new Response("ok"));
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  setDbForTests(undefined);
  resetHooksForTests();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const all = (t: typeof incidents | typeof alerts | typeof jobs) => getDb().select().from(t as typeof incidents).all();

describe("fingerprint / isRecovery", () => {
  it("fingerprint ignores numbers and ids", () => {
    expect(fingerprint("s", "RAM 91% auf iuk-server")).toBe(fingerprint("s", "RAM 95% auf iuk-server"));
    expect(fingerprint("s", "⚠️ Disk 2026-12-15T10:00:00Z abcdef0123456789")).toBe(fingerprint("s", "Disk 2026-12-16 11:11 deadbeef99887766"));
    expect(fingerprint("a", "x")).not.toBe(fingerprint("b", "x"));
  });
  it("detects recoveries", () => {
    expect(isRecovery("✅ RAM ok")).toBe(true);
    expect(isRecovery("Dienst wieder erreichbar")).toBe(true);
    expect(isRecovery("RAM 91%")).toBe(false);
  });
});

describe("ingestAlert", () => {
  it("ingest merges repeats into one incident", async () => {
    for (let i = 0; i < 60; i++) await ingestAlert({ source: "beszel", title: `RAM ${90 + (i % 5)}% hoch`, body: "x" }, T0 + i * 60_000);
    expect(all(incidents)).toHaveLength(1);
    expect(all(jobs)).toHaveLength(1);
    expect(all(alerts)).toHaveLength(60);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("a resolved incident does not absorb a later repeat", async () => {
    const first = await ingestAlert({ source: "s", title: "Disk voll", body: "x" }, T0);
    claimNext("ops");
    await finish(first.jobId!, { status: "done", outcome: "resolved" });
    const again = await ingestAlert({ source: "s", title: "Disk voll", body: "x" }, T0 + 31 * 60_000);
    expect(again.incidentId).not.toBe(first.incidentId);
    expect(again.jobId).not.toBeNull();
  });

  it("recovery resolves open incident without job", async () => {
    const a = await ingestAlert({ source: "s", title: "Dienst down", body: "x" }, T0);
    const r = await ingestAlert({ source: "s", title: "Dienst wieder erreichbar", body: "x" }, T0 + 60_000);
    expect(r).toEqual({ incidentId: a.incidentId, jobId: null, escalatedDirectly: false });
    expect(all(incidents)[0].status).toBe("resolved");
    expect(all(jobs)).toHaveLength(1);
    expect(all(alerts)).toHaveLength(2);
    expect((await ingestAlert({ source: "other", body: "✅ ok" }, T0)).incidentId).toBeNull();
    expect(all(alerts)).toHaveLength(2);
  });

  it("ingest escalates directly over hourly ops limit", async () => {
    for (let i = 0; i < 6; i++) expect((await ingestAlert({ source: "s", title: `Problem ${"abcdefghij"[i]}`, body: "x" }, T0 + i)).jobId).not.toBeNull();
    const r = await ingestAlert({ source: "s", title: "Problem z", body: "x" }, T0 + 10);
    expect(r).toMatchObject({ jobId: null, escalatedDirectly: true });
    expect(all(jobs)).toHaveLength(6);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][1].body).toBe("Limit erreicht, nicht automatisch bearbeitet");
  });

  it("escalates directly while a dev job is paused or the token is missing", async () => {
    enqueue("feature", {});
    claimNext("dev");
    getDb().update(jobs).set({ status: "paused", resumeAt: T0 }).run();
    expect((await ingestAlert({ source: "s", title: "A", body: "x" }, T0)).escalatedDirectly).toBe(true);
    getDb().update(jobs).set({ status: "done" }).run();
    vi.stubEnv("FACTORY_CLAUDE_OAUTH_TOKEN", "");
    expect((await ingestAlert({ source: "s", title: "B", body: "x" }, T0)).escalatedDirectly).toBe(true);
  });

  it("does not re-escalate a directly escalated storm within the window", async () => {
    vi.stubEnv("FACTORY_CLAUDE_OAUTH_TOKEN", "");
    for (let i = 0; i < 5; i++) await ingestAlert({ source: "s", title: "Storm", body: "x" }, T0 + i * 60_000);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(all(incidents)).toHaveLength(1);
  });
});

describe("ops finish hook", () => {
  async function finished(outcome: string, summary?: string) {
    registerFinishHook("ops", onOpsFinished);
    const { jobId, incidentId } = await ingestAlert({ source: "s", title: "RAM hoch", body: "x" }, T0);
    claimNext("ops");
    await finish(jobId!, { status: "done", outcome, summary });
    return getDb().select().from(incidents).where(eq(incidents.id, incidentId!)).get()!;
  }

  it("ops escalate outcome sends ntfy with click link", async () => {
    const inc = await finished("escalate", "Bitte prüfen");
    expect(inc.status).toBe("escalated");
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://ntfy.test/topic");
    expect(init.body).toBe("Bitte prüfen");
    expect(init.headers.Title).toBe("iuk-server: RAM hoch");
    expect(init.headers.Click).toBe(`https://factory.iuk-ue.de/admin/vorfaelle/${inc.id}`);
    expect(init.headers.Priority).toBe("4");
  });

  it("ops resolved outcome sends nothing", async () => {
    expect((await finished("resolved", "ok")).status).toBe("resolved");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("no_action closes, failure without report escalates", async () => {
    expect((await finished("no_action")).status).toBe("closed");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("missing outcome escalates with fallback summary", async () => {
    registerFinishHook("ops", onOpsFinished);
    const { jobId } = await ingestAlert({ source: "s", title: "X", body: "x" }, T0);
    claimNext("ops");
    await finish(jobId!, { status: "failed", outcome: "worker_lost" });
    expect(fetchMock.mock.calls[0][1].body).toBe("Agent ohne Ergebnis: worker_lost");
  });
});

describe("failed escalations", () => {
  it("ops hook with ntfy down marks escalation_failed, retry delivers", async () => {
    registerFinishHook("ops", onOpsFinished);
    fetchMock.mockRejectedValue(new Error("down"));
    const { jobId, incidentId } = await ingestAlert({ source: "s", title: "RAM hoch", body: "x" }, T0);
    claimNext("ops");
    vi.useFakeTimers();
    const done = finish(jobId!, { status: "done", outcome: "escalate", summary: "Bitte prüfen" });
    await vi.runAllTimersAsync();
    await done;
    vi.useRealTimers();
    const status = () => getDb().select().from(incidents).where(eq(incidents.id, incidentId!)).get()!.status;
    expect(status()).toBe("escalation_failed");
    fetchMock.mockClear();
    fetchMock.mockResolvedValue(new Response("ok"));
    await retryFailedEscalations(T0 + 60_000);
    expect(status()).toBe("escalated");
    expect(fetchMock.mock.calls[0][1].body).toBe("Bitte prüfen");
  });

  it("recovery also resolves escalated incidents", async () => {
    vi.stubEnv("FACTORY_CLAUDE_OAUTH_TOKEN", "");
    const a = await ingestAlert({ source: "s", title: "Down", body: "x" }, T0);
    expect(all(incidents)[0].status).toBe("escalated");
    await ingestAlert({ source: "s", title: "wieder erreichbar", body: "x" }, T0 + 1000);
    expect(all(incidents)[0]).toMatchObject({ id: a.incidentId, status: "resolved" });
  });

  it("direct escalation failure answers 502 once and keeps the alert", async () => {
    vi.stubEnv("FACTORY_CLAUDE_OAUTH_TOKEN", "");
    fetchMock.mockRejectedValue(new Error("down"));
    const res = await ingestRoute(new Request("http://x/api/alerts/ingest", {
      method: "POST",
      headers: { authorization: "Bearer secret", "content-type": "application/json" },
      body: JSON.stringify({ source: "s", body: "x" }),
    }));
    expect(res.status).toBe(502);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(all(alerts)).toHaveLength(1);
    expect(all(incidents)[0].status).toBe("escalation_failed");
  });
});

describe("routes", () => {
  const req = (url: string, init: RequestInit) => new Request(`http://x${url}`, { method: "POST", ...init });

  it("ntfy endpoint rejects wrong token", async () => {
    const res = await ntfyRoute(req("/api/alerts/ntfy/wrong", { body: "hi" }), { params: Promise.resolve({ token: "wrong" }) });
    expect(res.status).toBe(404);
    expect(all(incidents)).toHaveLength(0);
  });

  it("ntfy endpoint accepts the token and publish format", async () => {
    const res = await ntfyRoute(req("/api/alerts/ntfy/secret", { body: "RAM hoch", headers: { Title: "Beszel" } }), { params: Promise.resolve({ token: "secret" }) });
    expect(res.status).toBe(202);
    expect(all(incidents)[0].title).toBe("Beszel");
  });

  it("ingest returns 503 without ntfy_url, 401 without token", async () => {
    vi.stubEnv("FACTORY_NTFY_URL", "");
    const headers = { authorization: "Bearer secret", "content-type": "application/json" };
    const body = JSON.stringify({ source: "s", body: "x" });
    expect((await ingestRoute(req("/api/alerts/ingest", { body, headers }))).status).toBe(503);
    vi.stubEnv("FACTORY_NTFY_URL", "https://ntfy.test/topic");
    expect((await ingestRoute(req("/api/alerts/ingest", { body }))).status).toBe(401);
    expect((await ingestRoute(req("/api/alerts/ingest", { body, headers }))).status).toBe(202);
    expect((await ingestRoute(req("/api/alerts/ingest", { body: "text", headers: { authorization: "Bearer secret", "x-source": "cron" } }))).status).toBe(202);
    expect((await ingestRoute(req("/api/alerts/ingest", { body: "{}", headers }))).status).toBe(400);
  });
});
