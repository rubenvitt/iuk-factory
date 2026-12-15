import { mkdtempSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { openSession } from "./api.ts";

type Hit = { path: string; body: Buffer };
let server: Server | undefined;
afterEach(() => server?.close());

/** Job API stand-in: the first `failures` requests per path answer 503 (a restarting web), then 204; over `maxBytes` 413. */
async function flakyApi(failures: number, maxBytes = Infinity) {
  const hits: Hit[] = [];
  const seen = new Map<string, number>();
  server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const path = req.url!.split("/").at(-1)!;
      const n = (seen.get(path) ?? 0) + 1;
      seen.set(path, n);
      if (n <= failures) return res.writeHead(503).end("startet neu");
      if (Buffer.concat(chunks).length > maxBytes) return res.writeHead(413).end("Zu groß");
      hits.push({ path, body: Buffer.concat(chunks) });
      res.writeHead(204).end();
    });
  });
  await new Promise<void>((r) => server!.listen(0, "127.0.0.1", r));
  return { url: `http://127.0.0.1:${(server!.address() as AddressInfo).port}`, hits };
}

describe("session", () => {
  it("delivers every transcript line and the bundle across a web restart before finishing", async () => {
    const api = await flakyApi(4);
    const s = openSession(api.url, "tok", { id: "j1", token: "jt" }, { retryMs: 5 });
    for (let i = 1; i <= 450; i++) s.onLine(`{"n":${i}}`);
    const bundle = join(mkdtempSync(join(tmpdir(), "bundle-")), "out.bundle");
    writeFileSync(bundle, "BUNDLE");
    await s.uploadBundle(bundle);
    await s.finish({ status: "done", costUsd: 1 });

    const lines = api.hits.filter((h) => h.path === "transcript").flatMap((h) => h.body.toString().split("\n").filter(Boolean));
    expect(lines).toEqual(Array.from({ length: 450 }, (_, i) => `{"n":${i + 1}}`));
    expect(api.hits.find((h) => h.path === "bundle")?.body.toString()).toBe("BUNDLE");
    expect(api.hits.at(-1)).toMatchObject({ path: "finish" });
    expect(JSON.parse(api.hits.at(-1)!.body.toString())).toEqual({ status: "done", costUsd: 1 });
  });

  it("gives the agent the job token, never the role token", async () => {
    const api = await flakyApi(0);
    const s = openSession(api.url, "role-tok", { id: "j3", token: "job-tok" });
    expect(s.env).toEqual({ FACTORY_API_URL: api.url, FACTORY_JOB_ID: "j3", FACTORY_JOB_TOKEN: "job-tok" });
    await s.finish({ status: "done" });
  });

  it("keeps every transcript POST under 8 MB", async () => {
    const api = await flakyApi(0, 10 * 1024 * 1024);
    const s = openSession(api.url, "tok", { id: "j4", token: "jt" }, { retryMs: 5 });
    const line = (i: number) => JSON.stringify({ n: i, text: "x".repeat(210_000) });
    for (let i = 0; i < 50; i++) s.onLine(line(i));
    await s.finish({ status: "done" });
    const posts = api.hits.filter((h) => h.path === "transcript");
    expect(posts.length).toBeGreaterThan(1);
    for (const p of posts) expect(p.body.length).toBeLessThanOrEqual(8 * 1024 * 1024);
    expect(posts.flatMap((p) => p.body.toString().split("\n").filter(Boolean))).toEqual(Array.from({ length: 50 }, (_, i) => line(i)));
  });

  it("splits a batch the API refuses as too large instead of dropping it", async () => {
    const api = await flakyApi(0, 300_000);
    const s = openSession(api.url, "tok", { id: "j5", token: "jt" }, { retryMs: 5 });
    for (let i = 0; i < 4; i++) s.onLine(JSON.stringify({ n: i, text: "y".repeat(100_000) }));
    await s.finish({ status: "done" });
    const lines = api.hits.filter((h) => h.path === "transcript").flatMap((p) => p.body.toString().split("\n").filter(Boolean));
    expect(lines.map((l) => JSON.parse(l).n)).toEqual([0, 1, 2, 3]);
  });

  it("replaces oversized lines with a valid JSON marker", async () => {
    const api = await flakyApi(0);
    const s = openSession(api.url, "tok", { id: "j2", token: "jt" }, { retryMs: 5 });
    s.onLine(JSON.stringify({ type: "user", text: "x".repeat(300 * 1024) }));
    await s.finish({ status: "done" });
    const [line] = api.hits.find((h) => h.path === "transcript")!.body.toString().split("\n");
    expect(Buffer.byteLength(line)).toBeLessThanOrEqual(256 * 1024);
    expect(JSON.parse(line)).toMatchObject({ type: "factory_truncated", originalBytes: expect.any(Number) });
  });
});
