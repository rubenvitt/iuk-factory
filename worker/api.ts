import { openAsBlob } from "node:fs";

export type Role = "ops" | "dev";
export type Permissions = { allow?: string[]; deny?: string[] };
/** Shape of `RenderedJob` from src/lib/render-job.ts as the job API sends it. */
export type Job = {
  id: string;
  kind: "ops" | "feature" | "update_review" | "update_sweep";
  payload: unknown;
  prompt: string;
  claude: { oauthToken: string; maxTurns: number; timeoutMin: number; settings: { permissions?: Permissions } };
  cloneToken?: string;
  repo?: string;
};
export type FinishBody = { status: "done" | "failed" | "paused"; resumeAt?: number; costUsd?: number; error?: string };

/** One claimed job's link to the job API. */
export type Session = {
  /** FACTORY_* variables for the claude child, so `factory-report` reaches the API. */
  env: Record<string, string>;
  onLine(line: string): void;
  uploadBundle(file: string): Promise<void>;
  finish(body: FinishBody): Promise<void>;
};

/** The ops container gets the whole factory env file, hence the role-specific fallback. */
export function workerToken(role: Role, env: Record<string, string | undefined>): string | undefined {
  return env.FACTORY_WORKER_TOKEN || env[`FACTORY_WORKER_TOKEN_${role.toUpperCase()}`] || undefined;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const BATCH_LINES = 200;

class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/** POST with three tries on network errors and 5xx; 4xx is final. */
async function post(url: string, token: string, body: BodyInit, type: string): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(url, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": type }, body });
      if (res.ok) return;
      throw new HttpError(res.status, `${url}: HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
    } catch (e) {
      if ((e instanceof HttpError && e.status < 500) || attempt >= 3) throw e;
      await sleep(2_000 * attempt);
    }
  }
}

/** Starts transcript batching (every 2 s) and heartbeats (every 60 s) right at claim time. */
export function openSession(apiUrl: string, token: string, jobId: string): Session {
  const url = (p: string) => `${apiUrl}/api/worker/jobs/${jobId}/${p}`;
  const lines: string[] = [];
  let chain = Promise.resolve();
  const flush = () =>
    (chain = chain.then(async () => {
      while (lines.length) {
        const batch = lines.splice(0, BATCH_LINES);
        try {
          await post(url("transcript"), token, `${batch.join("\n")}\n`, "application/x-ndjson");
        } catch (e) {
          // keep the lines for the next tick unless the API refused them for good (e.g. 413)
          if (!(e instanceof HttpError && e.status < 500)) lines.unshift(...batch);
          console.error(`Transkript für Job ${jobId} nicht übertragen: ${(e as Error).message}`);
          return;
        }
      }
    }));
  const tick = setInterval(flush, 2_000);
  // an empty transcript POST is the heartbeat
  const beat = setInterval(() => {
    post(url("transcript"), token, "", "application/x-ndjson").catch((e) => console.error(`Heartbeat fehlgeschlagen: ${e.message}`));
  }, 60_000);
  return {
    env: { FACTORY_API_URL: apiUrl, FACTORY_WORKER_TOKEN: token, FACTORY_JOB_ID: jobId },
    onLine: (line) => void lines.push(line),
    uploadBundle: async (file) => post(url("bundle"), token, await openAsBlob(file), "application/octet-stream"),
    async finish(body) {
      clearInterval(tick);
      clearInterval(beat);
      await flush();
      await post(url("finish"), token, JSON.stringify(body), "application/json");
    },
  };
}
