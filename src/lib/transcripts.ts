import { appendFileSync, createWriteStream, mkdirSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";

export function dataDir(): string {
  return process.env.FACTORY_DATA_DIR ?? "/data/factory";
}

function fileIn(sub: string, name: string): string {
  const dir = join(dataDir(), sub);
  mkdirSync(dir, { recursive: true });
  return join(dir, name);
}

export function transcriptPath(jobId: string): string {
  return fileIn("transcripts", `${jobId}.jsonl`);
}

/** Append-only; guarantees the chunk ends with a newline so lines never merge. */
export function appendTranscript(jobId: string, text: string): void {
  if (!text) return;
  appendFileSync(transcriptPath(jobId), text.endsWith("\n") ? text : `${text}\n`);
}

export const maxTranscriptBytes = () => Number(process.env.FACTORY_MAX_TRANSCRIPT_BYTES ?? 10_000_000);
export const maxBundleBytes = () => Number(process.env.FACTORY_MAX_BUNDLE_BYTES ?? 200_000_000);

/** Streams to disk counting bytes; returns false (and removes the partial file) when `max` is exceeded. */
export async function writeBundle(jobId: string, body: ReadableStream<Uint8Array> | null, max: number): Promise<boolean> {
  const file = bundlePath(jobId);
  mkdirSync(dirname(file), { recursive: true });
  const out = createWriteStream(file);
  let size = 0;
  try {
    if (body)
      for await (const chunk of body as unknown as AsyncIterable<Uint8Array>) {
        size += chunk.byteLength;
        if (size > max) {
          out.destroy();
          rmSync(file, { force: true });
          return false;
        }
        if (!out.write(chunk)) await new Promise((r) => out.once("drain", r));
      }
    await new Promise<void>((res, rej) => out.end((e: Error | null | undefined) => (e ? rej(e) : res())));
    return true;
  } catch (e) {
    out.destroy();
    rmSync(file, { force: true });
    throw e;
  }
}

/** Path of an uploaded agent bundle; unlike writeBundle this creates nothing. */
export function bundlePath(jobId: string): string {
  return join(dataDir(), "bundles", `${jobId}.bundle`);
}
