import { openAsBlob } from "node:fs";

export type Role = "ops" | "dev";
export type Permissions = { allow?: string[]; deny?: string[] };
/** Shape of `RenderedJob` from src/lib/render-job.ts as the job API sends it. */
export type Job = {
  id: string;
  kind: "ops" | "feature" | "update_review" | "update_sweep" | "feature_review";
  payload: unknown;
  prompt: string;
  token: string;
  claude: { oauthToken: string; maxTurns: number; timeoutMin: number; settings: { permissions?: Permissions } };
  cloneToken?: string;
  repo?: string;
};
export type FinishBody = { status: "done" | "failed" | "paused"; resumeAt?: number; costUsd?: number; error?: string };

/** One claimed job's link to the job API. */
export type Session = {
  /** FACTORY_* variables for the claude child: API URL, job id and the job token (`factory-report` only), never the role token. */
  env: Record<string, string>;
  onLine(line: string): void;
  uploadBundle(file: string): Promise<void>;
  finish(body: FinishBody): Promise<void>;
};

/** Role token of the worker (never handed to the agent): FACTORY_WORKER_TOKEN, else the role-specific name as `web` knows it. */
export function workerToken(role: Role, env: Record<string, string | undefined>): string | undefined {
  return env.FACTORY_WORKER_TOKEN || env[`FACTORY_WORKER_TOKEN_${role.toUpperCase()}`] || undefined;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const BATCH_LINES = 200;
// the API takes ≤ 10 MB per POST: batches stay below 8 MB, a single tool result (a whole file) must not block a batch
const MAX_BATCH_BYTES = 8 * 1024 * 1024;
const MAX_LINE_BYTES = 256 * 1024;
const TRUNCATED_HEAD_CHARS = 16 * 1024;
// a web restart (rollout) takes about a minute: 8 tries with backoff capped at 30 s span ~90 s
const ATTEMPTS = 8;
const MAX_BACKOFF_MS = 30_000;
// finish waits this long for the transcript tail before it gives up on it
const TAIL_MS = 180_000;

const backoff = (attempt: number, retryMs: number) => Math.min(retryMs * 2 ** (attempt - 1), MAX_BACKOFF_MS);

class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/** POST with retries on network errors and 5xx; 4xx is final. */
async function post(url: string, token: string, body: BodyInit, type: string, retryMs: number): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(url, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": type }, body });
      if (res.ok) return;
      throw new HttpError(res.status, `${url}: HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
    } catch (e) {
      if ((e instanceof HttpError && e.status < 500) || attempt >= ATTEMPTS) throw e;
      await sleep(backoff(attempt, retryMs));
    }
  }
}

function capLine(line: string): string {
  const bytes = Buffer.byteLength(line);
  if (bytes <= MAX_LINE_BYTES) return line;
  return JSON.stringify({ type: "factory_truncated", originalBytes: bytes, head: line.slice(0, TRUNCATED_HEAD_CHARS) });
}

/** Starts transcript batching (every 2 s) and heartbeats (every 60 s) right at claim time; `token` is the role token. */
export function openSession(apiUrl: string, token: string, job: Pick<Job, "id" | "token">, opts: { retryMs?: number } = {}): Session {
  const jobId = job.id;
  const retryMs = opts.retryMs ?? 1_000;
  const url = (p: string) => `${apiUrl}/api/worker/jobs/${jobId}/${p}`;
  const send = (p: string, body: BodyInit, type: string) => post(url(p), token, body, type, retryMs);
  const lines: string[] = [];

  /** Sends what is buffered; true when the buffer is empty afterwards. Concurrent calls share one drain. */
  const drain = async (): Promise<boolean> => {
    let maxLines = BATCH_LINES;
    while (lines.length) {
      let n = 0;
      for (let bytes = 0; n < Math.min(lines.length, maxLines); n++) {
        bytes += Buffer.byteLength(lines[n]) + 1;
        if (n > 0 && bytes > MAX_BATCH_BYTES) break;
      }
      const batch = lines.splice(0, n);
      try {
        await send("transcript", `${batch.join("\n")}\n`, "application/x-ndjson");
      } catch (e) {
        // too large after all: halve the batch and try again
        if (e instanceof HttpError && e.status === 413 && batch.length > 1) {
          lines.unshift(...batch);
          maxLines = Math.ceil(batch.length / 2);
          continue;
        }
        console.error(`Transkript für Job ${jobId} nicht übertragen: ${(e as Error).message}`);
        // refused for good (4xx): drop this batch, keep going; otherwise keep it for the next try
        if (e instanceof HttpError && e.status < 500) continue;
        lines.unshift(...batch);
        return false;
      }
    }
    return true;
  };
  let inFlight: Promise<boolean> | null = null;
  const flush = () => (inFlight ??= drain().finally(() => (inFlight = null)));

  const tick = setInterval(flush, 2_000);
  // an empty transcript POST is the heartbeat
  const beat = setInterval(() => {
    send("transcript", "", "application/x-ndjson").catch((e) => console.error(`Heartbeat fehlgeschlagen: ${e.message}`));
  }, 60_000);
  return {
    env: { FACTORY_API_URL: apiUrl, FACTORY_JOB_ID: jobId, FACTORY_JOB_TOKEN: job.token },
    onLine: (line) => void lines.push(capLine(line)),
    uploadBundle: async (file) => send("bundle", await openAsBlob(file), "application/octet-stream"),
    async finish(body) {
      clearInterval(tick);
      clearInterval(beat);
      const deadline = Date.now() + TAIL_MS;
      for (let attempt = 1; !(await flush()) && Date.now() < deadline; attempt++) await sleep(backoff(attempt, retryMs));
      await send("finish", JSON.stringify(body), "application/json");
    },
  };
}
