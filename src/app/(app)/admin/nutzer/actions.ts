"use server";

import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/auth";
import { getDb } from "@/lib/db";
import { users } from "@/lib/db/schema";
import type { ActionResult } from "../einstellungen/actions";

/** null = the default from the settings applies. */
export async function setQuotaOverride(userId: string, value: number | null): Promise<ActionResult> {
  await requireAdmin();
  if (value !== null && (!Number.isInteger(value) || value < 0 || value > 100))
    return { ok: false, error: "Das Kontingent muss eine ganze Zahl von 0 bis 100 sein." };
  getDb().update(users).set({ quotaOverride: value }).where(eq(users.id, userId)).run();
  revalidatePath("/admin/nutzer");
  return { ok: true };
}

export async function setBlocked(userId: string, blocked: boolean): Promise<ActionResult> {
  const { user } = await requireAdmin();
  if (blocked && user.id === userId) return { ok: false, error: "Du kannst dich nicht selbst sperren." };
  getDb().update(users).set({ blocked: blocked ? 1 : 0 }).where(eq(users.id, userId)).run();
  revalidatePath("/admin/nutzer");
  return { ok: true };
}
