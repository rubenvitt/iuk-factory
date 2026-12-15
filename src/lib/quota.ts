import { and, count, eq } from "drizzle-orm";
import { getDb } from "./db";
import { requests, users } from "./db/schema";
import { getSetting } from "./settings";
import { weekKey } from "./time";

const usedIn = (week: string, userId?: string): number =>
  getDb()
    .select({ n: count() })
    .from(requests)
    .where(and(eq(requests.weekKey, week), eq(requests.refunded, 0), userId ? eq(requests.userId, userId) : undefined))
    .get()!.n;

export function quotaFor(userId: string, now = new Date()): { limit: number; used: number; left: number } {
  const u = getDb().select({ o: users.quotaOverride }).from(users).where(eq(users.id, userId)).get();
  const limit = u?.o ?? getSetting("quota_default");
  const used = usedIn(weekKey(now), userId);
  return { limit, used, left: Math.max(0, limit - used) };
}

export function globalLeft(now = new Date()): number {
  return Math.max(0, getSetting("quota_global") - usedIn(weekKey(now)));
}
