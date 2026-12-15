"use server";

import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/auth";
import { cancelRequest } from "@/lib/requests";
import type { ActionResult } from "../einstellungen/actions";

export async function cancelWish(requestId: string): Promise<ActionResult> {
  await requireAdmin();
  try {
    cancelRequest(requestId);
  } catch (err) {
    return { ok: false, error: (err as Error).message };
  }
  revalidatePath("/admin/wuensche");
  return { ok: true };
}
