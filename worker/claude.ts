import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";

export type ClaudeResult = { kind: "ok" | "error" | "rate_limited" | "timeout"; costUsd?: number; resetAt?: number; message?: string };
export type ClaudeOptions = {
  prompt: string;
  cwd: string;
  oauthToken: string;
  maxTurns: number;
  timeoutMin: number;
  settings: object;
  allowedTools?: string[];
  /** FACTORY_* and GIT_* variables for the child; anything else is dropped. */
  env?: Record<string, string>;
  onLine(line: string): void;
};

const HOUR_MS = 3_600_000;
const KILL_GRACE_MS = 10_000;
// The child never sees the worker's own environment (the ops container holds every factory secret).
const PARENT_ENV = ["PATH", "HOME", "LANG", "LC_ALL", "TZ", "TMPDIR"];
const EXTRA_ENV = /^(FACTORY_(API_URL|WORKER_TOKEN|JOB_ID)|GIT_[A-Z_]+)$/;

export function childEnv(oauthToken: string, extra: Record<string, string> = {}): Record<string, string> {
  const env: Record<string, string> = {};
  for (const k of PARENT_ENV) if (process.env[k]) env[k] = process.env[k];
  for (const [k, v] of Object.entries(extra)) if (EXTRA_ENV.test(k)) env[k] = v;
  env.CLAUDE_CODE_OAUTH_TOKEN = oauthToken;
  return env;
}

/** Offset of Europe/Berlin against UTC at instant `ms`. */
function berlinOffset(ms: number): number {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone: "Europe/Berlin",
      hourCycle: "h23",
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
      second: "numeric",
    })
      .formatToParts(ms)
      .map((x) => [x.type, x.value]),
  );
  return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - Math.floor(ms / 1000) * 1000;
}

/** Next instant after `now` at which the Berlin wall clock shows `text` ("3pm", "3:45pm", "15:30"). */
export function nextBerlinTime(text: string, now = Date.now()): number | null {
  const m = /^(\d{1,2})(?::(\d{2}))?\s*([ap]m)?\b/i.exec(text.trim());
  if (!m) return null;
  let hour = Number(m[1]);
  const minute = Number(m[2] ?? 0);
  const ampm = m[3]?.toLowerCase();
  if (ampm === "pm" && hour < 12) hour += 12;
  if (ampm === "am" && hour === 12) hour = 0;
  if (hour > 23 || minute > 59) return null;
  const today = new Date(now + berlinOffset(now));
  for (let day = 0; day <= 1; day++) {
    const wall = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() + day, hour, minute);
    // two steps, so a DST switch between now and the reset time is honoured
    const at = wall - berlinOffset(wall - berlinOffset(now));
    if (at > now) return at;
  }
  return null;
}

const LIMIT_TEXT = /(hit|reached) your .*limit|limit reached/i;
const RESETS = /resets? (?:at )?([0-9:apm\s]+)/i;

/**
 * Subscription limit in a stream-json line: an `api_retry` event of category `rate_limit`, or an error result
 * saying "You've hit your … limit · resets 3:45pm" or carrying `api_error: "rate_limit"`. The exact shapes are
 * undocumented, so the checks look at the whole serialised line. Unknown reset time → now + 1 h.
 */
export function detectRateLimit(line: object, now = Date.now()): { resetAt: number } | null {
  const o = line as Record<string, unknown>;
  const text = JSON.stringify(o);
  const hit =
    (o.type === "system" && o.subtype === "api_retry" && /rate_limit/i.test(text)) ||
    (o.type === "result" && o.is_error === true && (LIMIT_TEXT.test(text) || /rate_limit/i.test(String(o.api_error ?? ""))));
  if (!hit) return null;
  const reset = RESETS.exec(text)?.[1];
  return { resetAt: (reset && nextBerlinTime(reset, now)) || now + HOUR_MS };
}

/** Runs `claude -p` headless; stream-json lines go to `onLine` as they arrive. */
export function runClaude(o: ClaudeOptions): Promise<ClaudeResult> {
  // outside the agent's working directory, so the file never lands in a commit
  const dir = mkdtempSync(join(tmpdir(), "claude-settings-"));
  const settingsFile = join(dir, "settings.json");
  writeFileSync(settingsFile, JSON.stringify(o.settings));
  const args = ["-p", o.prompt, "--output-format", "stream-json", "--verbose", "--max-turns", String(o.maxTurns)];
  args.push("--permission-mode", "dontAsk", "--settings", settingsFile);
  if (o.allowedTools?.length) args.push("--allowedTools", o.allowedTools.join(","));

  const child = spawn(process.env.FACTORY_CLAUDE_BIN ?? "claude", args, {
    cwd: o.cwd,
    env: childEnv(o.oauthToken, o.env),
    stdio: ["ignore", "pipe", "pipe"],
    // own process group: tool subprocesses die with claude and cannot hold stdout open
    detached: true,
  });
  const signal = (sig: NodeJS.Signals) => {
    try {
      process.kill(-child.pid!, sig);
    } catch {
      // already gone
    }
  };
  let killTimer: NodeJS.Timeout | undefined;
  const terminate = () => {
    signal("SIGTERM");
    killTimer ??= setTimeout(() => signal("SIGKILL"), KILL_GRACE_MS);
  };
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    terminate();
  }, o.timeoutMin * 60_000);

  let rateLimit: { resetAt: number } | null = null;
  let result: Record<string, unknown> | undefined;
  let stderr = "";
  child.stderr.on("data", (d) => (stderr = (stderr + d).slice(-4_000)));
  createInterface({ input: child.stdout }).on("line", (line) => {
    if (!line.trim()) return;
    o.onLine(line);
    let event: Record<string, unknown>;
    try {
      event = JSON.parse(line);
    } catch {
      return;
    }
    if (event?.type === "result") result = event;
    // the limit will not lift within this run; stop instead of letting claude retry until the timeout
    if (!rateLimit && event && (rateLimit = detectRateLimit(event))) terminate();
  });

  return new Promise((resolve) => {
    let spawnError: Error | undefined;
    child.on("error", (e) => (spawnError = e));
    child.on("close", (code) => {
      clearTimeout(timer);
      clearTimeout(killTimer);
      rmSync(dir, { recursive: true, force: true });
      const costUsd = typeof result?.total_cost_usd === "number" ? result.total_cost_usd : undefined;
      const withCost = costUsd === undefined ? {} : { costUsd };
      if (rateLimit) return resolve({ kind: "rate_limited", resetAt: rateLimit.resetAt, ...withCost });
      if (timedOut) return resolve({ kind: "timeout", message: `Zeitlimit von ${o.timeoutMin} min überschritten`, ...withCost });
      if (result && result.is_error === false) return resolve({ kind: "ok", ...withCost });
      const why = spawnError?.message || String(result?.result ?? result?.subtype ?? "") || stderr.trim();
      resolve({ kind: "error", message: `claude endete mit Code ${code}${why ? `: ${why}` : ""}`, ...withCost });
    });
  });
}
