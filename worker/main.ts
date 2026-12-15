import { parseArgs } from "node:util";
import { openSession, workerToken, type Job, type Role } from "./api.ts";
import { runDevJob } from "./dev.ts";
import { runOpsJob } from "./ops.ts";

const USAGE = `Aufruf: factory-worker --role ops|dev

Holt Jobs von der Job-API der IUK-Factory und führt sie mit Claude Code aus.
Die Rolle ops arbeitet in einer Schleife, die Rolle dev endet nach einem Job (Docker startet sie frisch).

Umgebung:
  FACTORY_API_URL       Job-API, z. B. http://factory-web:3000
  FACTORY_WORKER_TOKEN  Token der Rolle (sonst FACTORY_WORKER_TOKEN_OPS bzw. FACTORY_WORKER_TOKEN_DEV)
  FACTORY_WORK_DIR      Arbeitsbereich der Rolle dev (Standard /work, wird vor jedem Job geleert)
  FACTORY_CLAUDE_BIN    Claude-Code-Programm (Standard claude)`;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** One long-poll; null when there is no job or the API is unreachable. */
async function nextJob(apiUrl: string, token: string, role: Role): Promise<Job | null> {
  const started = Date.now();
  try {
    const res = await fetch(`${apiUrl}/api/worker/next?role=${role}`, { headers: { authorization: `Bearer ${token}` } });
    if (res.status === 200) return ((await res.json()) as { job: Job }).job;
    if (res.status !== 204) console.error(`Job-API antwortet mit HTTP ${res.status}`);
  } catch (e) {
    console.error(`Job-API nicht erreichbar: ${(e as Error).message}`);
  }
  // a quick answer means no long-poll happened (no Claude token yet, API down): do not hammer the API
  if (Date.now() - started < 1_000) await sleep(5_000);
  return null;
}

export async function main(argv: string[]): Promise<void> {
  const { values } = parseArgs({ args: argv, options: { role: { type: "string" }, help: { type: "boolean", short: "h" } } });
  if (values.help) return console.log(USAGE);
  const role = values.role;
  if (role !== "ops" && role !== "dev") {
    console.error(USAGE);
    process.exit(64);
  }
  const apiUrl = process.env.FACTORY_API_URL;
  const token = workerToken(role, process.env);
  if (!apiUrl || !token) {
    console.error("FACTORY_API_URL und FACTORY_WORKER_TOKEN müssen gesetzt sein.");
    process.exit(64);
  }
  // as PID 1 in the container node would ignore SIGTERM and every `docker stop` would wait for SIGKILL
  process.once("SIGTERM", () => process.exit(143));
  console.log(`factory-worker (${role}) fragt ${apiUrl} nach Jobs`);

  for (;;) {
    const job = await nextJob(apiUrl, token, role);
    if (!job) continue;
    console.log(`Job ${job.id} (${job.kind}) übernommen`);
    const session = openSession(apiUrl, token, job.id);
    try {
      if (role === "ops") await runOpsJob(job, session);
      else await runDevJob(job, session, { workDir: process.env.FACTORY_WORK_DIR ?? "/work" });
      console.log(`Job ${job.id} beendet`);
    } catch (e) {
      const error = (e as Error).message;
      console.error(`Job ${job.id} fehlgeschlagen: ${error}`);
      await session.finish({ status: "failed", error }).catch((f) => console.error(`finish fehlgeschlagen: ${f.message}`));
    }
    if (role === "dev") process.exit(0);
  }
}
