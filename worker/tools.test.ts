import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer as createHttpServer } from "node:http";
import { createServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const bin = (name: string) => join(import.meta.dirname, "..", "bin", name);
const exec = (file: string, args: string[], env: Record<string, string>, cwd?: string) =>
  new Promise<{ code: number; stdout: string; stderr: string }>((resolve) =>
    execFile(file, args, { cwd, env: { PATH: process.env.PATH!, ...env } }, (err, stdout, stderr) =>
      resolve({ code: err ? Number(err.code) : 0, stdout, stderr }),
    ),
  );

describe("iuk-act", () => {
  it("sends one JSON line and exits with the broker's code", async () => {
    const dir = mkdtempSync(join(tmpdir(), "act-"));
    const sock = join(dir, "b.sock");
    let request = "";
    const server = createServer((c) => {
      c.on("data", (d) => (request += d));
      c.on("end", () => c.end("Platte: 97 %\nnoch eine Zeile\nEXIT 3\n"));
    });
    await new Promise<void>((r) => server.listen(sock, r));
    const res = await exec(bin("iuk-act"), ["disk", "--top", "5"], { FACTORY_BROKER_SOCKET: sock, FACTORY_JOB_ID: "j1" });
    server.close();
    expect(request).toBe('{"action":"disk","args":["--top","5"],"job":"j1"}\n');
    expect(res).toMatchObject({ code: 3, stdout: "Platte: 97 %\nnoch eine Zeile\n" });
  });

  it("sends job \"-\" outside a job", async () => {
    const dir = mkdtempSync(join(tmpdir(), "act-"));
    const sock = join(dir, "b.sock");
    let request = "";
    const server = createServer((c) => {
      c.on("data", (d) => (request += d));
      c.on("end", () => c.end("EXIT 0\n"));
    });
    await new Promise<void>((r) => server.listen(sock, r));
    await exec(bin("iuk-act"), ["status"], { FACTORY_BROKER_SOCKET: sock });
    await exec(bin("iuk-act"), ["status"], { FACTORY_BROKER_SOCKET: sock, FACTORY_JOB_ID: "" });
    server.close();
    expect(request).toBe('{"action":"status","args":[],"job":"-"}\n'.repeat(2));
  });
});

describe("factory-report", () => {
  it("posts outcome, summary and the PR text as details", async () => {
    let seen: { url?: string; auth?: string; body?: unknown } = {};
    const server = createHttpServer((req, res) => {
      let data = "";
      req.on("data", (d) => (data += d));
      req.on("end", () => {
        seen = { url: req.url, auth: req.headers.authorization, body: JSON.parse(data) };
        res.writeHead(204).end();
      });
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const file = join(mkdtempSync(join(tmpdir(), "rep-")), "pr.md");
    writeFileSync(file, "Neuer Filter.\n");
    const env = {
      FACTORY_API_URL: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
      FACTORY_JOB_TOKEN: "tok",
      FACTORY_JOB_ID: "j1",
      TMPDIR: tmpdir(),
    };
    const ok = await exec(bin("factory-report"), ["pr", "Filter nach Fälligkeit", "--body-file", file], env);
    const bad = await exec(bin("factory-report"), ["merged", "x"], env);
    expect(ok.code).toBe(0);
    expect(seen).toEqual({
      url: "/api/worker/jobs/j1/report",
      auth: "Bearer tok",
      body: { outcome: "pr", summary: "Filter nach Fälligkeit", details: { prTitle: "Filter nach Fälligkeit", prBody: "Neuer Filter.\n" } },
    });
    expect(bad.code).toBe(64);
    const question = await exec(bin("factory-report"), ["question", "Welche Spalte?"], env);
    server.close();
    expect(question.code).toBe(0);
    expect(seen.body).toEqual({ outcome: "question", summary: "Welche Spalte?" });
  });

  it("reads --body-file only for pr and review, and only below cwd or the temp dir", async () => {
    const root = mkdtempSync(join(tmpdir(), "rep-"));
    const [cwd, tmp, elsewhere] = ["cwd", "tmp", "elsewhere"].map((d) => join(root, d));
    for (const d of [cwd, tmp, elsewhere]) mkdirSync(d);
    for (const d of [cwd, tmp, elsewhere]) writeFileSync(join(d, "body.md"), "Text\n");
    symlinkSync(join(elsewhere, "body.md"), join(cwd, "link.md"));
    // no server: an accepted file fails later with 69 (API unreachable), a refused one before that
    const env = { FACTORY_API_URL: "http://127.0.0.1:9", FACTORY_JOB_TOKEN: "t", FACTORY_JOB_ID: "j", TMPDIR: tmp };
    const report = (outcome: string, file: string, ...extra: string[]) =>
      exec(bin("factory-report"), [outcome, "x", "--body-file", file, ...extra], env, cwd);
    expect((await report("pr", join(cwd, "body.md"))).code).toBe(69);
    expect((await report("review", join(tmp, "body.md"), "--verdict", "merge")).code).toBe(69);
    expect((await report("pr", join(elsewhere, "body.md"))).code).toBe(77);
    expect((await report("pr", join(cwd, "link.md"))).code).toBe(77);
    expect((await report("resolved", join(cwd, "body.md"))).code).toBe(64);
  });

  it("review needs a verdict of merge, hold or adjust, and only review takes one", async () => {
    let seen: unknown;
    const server = createHttpServer((req, res) => {
      let data = "";
      req.on("data", (d) => (data += d));
      req.on("end", () => {
        seen = JSON.parse(data);
        res.writeHead(204).end();
      });
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const env = { FACTORY_API_URL: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, FACTORY_JOB_TOKEN: "t", FACTORY_JOB_ID: "j" };
    const report = (...args: string[]) => exec(bin("factory-report"), args, env);
    const missing = await report("review", "Patch-Update, mergen");
    const bad = await report("review", "Patch-Update, mergen", "--verdict", "yes");
    const elsewhere = await report("resolved", "x", "--verdict", "merge");
    const ok = await report("review", "Patch-Update, mergen", "--verdict", "merge");
    server.close();
    expect([missing.code, bad.code, elsewhere.code]).toEqual([64, 64, 64]);
    expect(missing.stderr).toContain("--verdict");
    expect(ok.code).toBe(0);
    expect(seen).toEqual({ outcome: "review", summary: "Patch-Update, mergen", details: { verdict: "merge" } });
  });
});
