export async function register(): Promise<void> {
  const g = globalThis as { __factorySchedulerStarted?: boolean };
  if (process.env.NEXT_RUNTIME !== "nodejs" || process.env.NODE_ENV === "test" || g.__factorySchedulerStarted) return;
  g.__factorySchedulerStarted = true;
  const { tick } = await import("./lib/scheduler");
  setInterval(() => void tick(), 60_000);
}
