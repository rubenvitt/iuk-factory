export async function register(): Promise<void> {
  const g = globalThis as { __factorySchedulerStarted?: boolean };
  if (process.env.NEXT_RUNTIME === "nodejs" && process.env.NODE_ENV !== "test" && !g.__factorySchedulerStarted) {
    g.__factorySchedulerStarted = true;
    const { startScheduler } = await import("./lib/scheduler");
    startScheduler();
  }
}
