import { retryFailedEscalations } from "./alerts";
import { gh, isInstalled } from "./github/app";
import { mergeReadyFeatures } from "./github/feature-merge";
import { enqueue, failUnclaimedOps, reapStale, replayUnfinalized } from "./jobs";
import { sendNtfy } from "./ntfy";
import { autoCloseRequests, syncRequestPrs } from "./requests";
import { getSetting, setSetting } from "./settings";
import { weekKey } from "./time";

const POLL_MS = 15 * 60_000;
const TOKEN_WARN_MS = 335 * 86_400_000;
const TOKEN_EXPIRY_MS = 365 * 86_400_000;
let running = false;
let lastPoll = 0;

export function resetSchedulerForTests(): void {
  lastPoll = 0;
  running = false;
}

type Pr = { number: number; title: string; html_url: string; head: { sha: string }; user: { login: string } };

async function pollDependabot(): Promise<void> {
  for (const repo of new Set([getSetting("suite_repo"), getSetting("server_repo")])) {
    // shortcut: first 100 open PRs only, enough for a bot-managed queue
    const open = await gh<Pr[]>(`/repos/${repo}/pulls?state=open&per_page=100`);
    const reviewed = new Set<string>(JSON.parse(getSetting("reviewed_prs")));
    const keys = new Set<string>();
    for (const pr of open) {
      if (pr.user.login !== "dependabot[bot]") continue;
      const key = `${repo}#${pr.number}@${pr.head.sha}`;
      keys.add(key);
      if (!reviewed.has(key)) {
        enqueue("update_review", { repo, number: pr.number, title: pr.title, url: pr.html_url, headSha: pr.head.sha });
      }
    }
    // persisted per repo (a later repo failing must not re-enqueue this one); bounded to still-open PRs
    const next = [...reviewed].filter((k) => !k.startsWith(`${repo}#`)).concat([...keys]);
    setSetting("reviewed_prs", JSON.stringify(next));
  }
}

function berlin(now: number): { weekday: number; hour: number } {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone: "Europe/Berlin", weekday: "short", hour: "2-digit", hourCycle: "h23" })
      .formatToParts(new Date(now))
      .map((x) => [x.type, x.value]),
  );
  return { weekday: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].indexOf(p.weekday) + 1, hour: Number(p.hour) };
}

function sweepIfDue(now: number): void {
  const { weekday, hour } = berlin(now);
  const week = weekKey(new Date(now));
  if (weekday !== getSetting("sweep_weekday") || hour < getSetting("sweep_hour")) return;
  if (getSetting("last_sweep_week") === week) return;
  enqueue("update_sweep", { repo: getSetting("suite_repo") });
  setSetting("last_sweep_week", week);
}

async function warnTokenExpiry(now: number): Promise<void> {
  const raw = getSetting("claude_token_set_at");
  const setAt = Number(raw) || Date.parse(raw);
  const month = new Date(now).toISOString().slice(0, 7);
  const age = now - setAt;
  if (!setAt || age <= TOKEN_WARN_MS) return;
  // after a year: say "expired" once per token, then stay quiet
  const marker = age > TOKEN_EXPIRY_MS ? `expired:${setAt}` : month;
  if (getSetting("token_warned_month") === marker) return;
  const body = age > TOKEN_EXPIRY_MS ? "Claude-Token ist abgelaufen" : "Claude-Token läuft in 30 Tagen ab";
  await sendNtfy({ title: "Dark Factory", body });
  setSetting("token_warned_month", marker);
}

/** One scheduler pass; every step is isolated so a failing one cannot block the others. */
export async function tick(now = Date.now()): Promise<void> {
  if (running) return;
  running = true;
  try {
    await runSteps(now);
  } finally {
    running = false;
  }
}

export function startScheduler(): void {
  setInterval(() => void tick(), 60_000);
}

async function runSteps(now: number): Promise<void> {
  const steps: [string, () => unknown][] = [
    ["reapStale", () => reapStale(now)],
    ["replayUnfinalized", () => replayUnfinalized(now)],
    ["failUnclaimedOps", () => failUnclaimedOps(now)],
    ["retryFailedEscalations", () => retryFailedEscalations(now)],
    ["tokenExpiry", () => warnTokenExpiry(now)],
    ["autoCloseRequests", () => autoCloseRequests(now)],
  ];
  if (isInstalled()) {
    steps.push(["sweep", () => sweepIfDue(now)]);
    steps.push(["featureMerge", () => mergeReadyFeatures(now)]);
    if (now - lastPoll >= POLL_MS) {
      lastPoll = now;
      steps.push(["dependabot", pollDependabot]);
      steps.push(["requestPrs", () => syncRequestPrs(now)]);
    }
  }
  for (const [name, fn] of steps) {
    try {
      await fn();
    } catch (err) {
      console.error(`Zeitplan: ${name} fehlgeschlagen`, err);
    }
  }
}
