"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/auth";
import { QuotaError, submitRequest } from "@/lib/requests";

export type SubmitResult = { ok: true } | { ok: false; error: string };

export async function submitWish(input: { title: string; description: string; module: string }): Promise<SubmitResult> {
  const { user } = await requireUser();
  try {
    await submitRequest(user.id, input);
  } catch (err) {
    return { ok: false, error: (err as Error).message };
  }
  revalidatePath("/wuensche");
  return { ok: true };
}
