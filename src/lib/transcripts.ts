import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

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

export function writeBundle(jobId: string, data: Uint8Array): void {
  writeFileSync(fileIn("bundles", `${jobId}.bundle`), data);
}
