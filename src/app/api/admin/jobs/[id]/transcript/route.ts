import { closeSync, fstatSync, openSync, readSync } from "node:fs";
import { requireUser } from "@/auth";
import { getJob } from "@/lib/jobs";
import { transcriptPath } from "@/lib/transcripts";

export const dynamic = "force-dynamic";

const CHUNK = 512 * 1024;

function parse(line: string): object {
  try {
    const v: unknown = JSON.parse(line);
    if (v && typeof v === "object") return v;
  } catch {}
  return { type: "unparsed", line };
}

/** Complete lines from byte `from` on, at least one chunk; a line still being written stays for the next call. */
function readChunk(file: string, from: number): { lines: object[]; next: number; size: number } {
  let fd: number;
  try {
    fd = openSync(file, "r");
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return { lines: [], next: 0, size: 0 };
    throw e;
  }
  try {
    const size = fstatSync(fd).size;
    const start = Math.min(from, size);
    let len = Math.min(CHUNK, size - start);
    while (len > 0) {
      const buf = Buffer.alloc(len);
      readSync(fd, buf, 0, len, start);
      const cut = buf.lastIndexOf(10);
      if (cut >= 0) {
        const lines = buf.subarray(0, cut).toString("utf8").split("\n").filter((l) => l.trim()).map(parse);
        return { lines, next: start + cut + 1, size };
      }
      if (start + len >= size) break;
      len = Math.min(len * 2, size - start); // one line longer than a chunk
    }
    return { lines: [], next: start, size };
  } finally {
    closeSync(fd);
  }
}

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { role } = await requireUser();
  if (role !== "admin") return new Response("Nur für Admins", { status: 403 });
  const { id } = await ctx.params;
  const job = getJob(id); // only ids from the DB reach the file system
  if (!job) return new Response("Unbekannter Job", { status: 404 });
  const from = Math.max(0, Math.floor(Number(new URL(req.url).searchParams.get("from"))) || 0);
  return Response.json({ ...readChunk(transcriptPath(job.id), from), status: job.status });
}
