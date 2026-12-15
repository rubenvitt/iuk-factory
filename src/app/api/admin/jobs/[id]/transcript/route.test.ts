import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openTestDb, setDbForTests } from "@/lib/db";
import { enqueue } from "@/lib/jobs";
import { appendTranscript } from "@/lib/transcripts";
import { GET } from "./route";

const requireUser = vi.hoisted(() => vi.fn());
vi.mock("@/auth", () => ({ requireUser }));

const get = (id: string, from?: number) =>
  GET(new Request(`http://x/api/admin/jobs/${id}/transcript${from === undefined ? "" : `?from=${from}`}`), { params: Promise.resolve({ id }) });

beforeEach(() => {
  process.env.FACTORY_DATA_DIR = mkdtempSync(join(tmpdir(), "factory-"));
  setDbForTests(openTestDb());
  requireUser.mockReset().mockResolvedValue({ user: { id: "a" }, role: "admin" });
});
afterEach(() => {
  setDbForTests(undefined);
  delete process.env.FACTORY_DATA_DIR;
});

describe("admin transcript api", () => {
  it("non-admin gets 403 on admin transcript api", async () => {
    requireUser.mockResolvedValue({ user: { id: "u" }, role: "user" });
    const job = enqueue("ops", {});
    appendTranscript(job.id, '{"type":"system"}');
    expect((await get(job.id)).status).toBe(403);
  });

  it("404 for an unknown job", async () => {
    expect((await get("../../etc/passwd")).status).toBe(404);
  });

  it("returns complete lines from an offset and keeps unparsable ones", async () => {
    const job = enqueue("ops", {});
    expect(await (await get(job.id)).json()).toEqual({ lines: [], next: 0, size: 0, status: "queued" });
    appendTranscript(job.id, '{"type":"system","subtype":"init"}\nkein json\n');
    const first = await (await get(job.id)).json();
    expect(first.lines).toEqual([{ type: "system", subtype: "init" }, { type: "unparsed", line: "kein json" }]);
    expect(first.next).toBe(first.size);
    appendTranscript(job.id, '{"type":"result"}');
    const second = await (await get(job.id, first.next)).json();
    expect(second.lines).toEqual([{ type: "result" }]);
    expect((await (await get(job.id, second.next)).json()).lines).toEqual([]);
  });
});
