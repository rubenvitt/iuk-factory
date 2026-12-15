import { execFile } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { createServer as createHttpServer } from "node:http";
import { createServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const bin = (name: string) => join(import.meta.dirname, "..", "bin", name);
const exec = (file: string, args: string[], env: Record<string, string>) =>
  new Promise<{ code: number; stdout: string; stderr: string }>((resolve) =>
    execFile(file, args, { env: { PATH: process.env.PATH!, ...env } }, (err, stdout, stderr) =>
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
      FACTORY_WORKER_TOKEN: "tok",
      FACTORY_JOB_ID: "j1",
    };
    const ok = await exec(bin("factory-report"), ["pr", "Filter nach Fälligkeit", "--body-file", file], env);
    const bad = await exec(bin("factory-report"), ["merged", "x"], env);
    server.close();
    expect(ok.code).toBe(0);
    expect(seen).toEqual({
      url: "/api/worker/jobs/j1/report",
      auth: "Bearer tok",
      body: { outcome: "pr", summary: "Filter nach Fälligkeit", details: { prTitle: "Filter nach Fälligkeit", prBody: "Neuer Filter.\n" } },
    });
    expect(bad.code).toBe(64);
  });
});
