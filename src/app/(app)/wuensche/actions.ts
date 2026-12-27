"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/auth";
import { answerRequest, closeRequest, submitRequest } from "@/lib/requests";
import { disableUserNtfy, enableUserNtfy } from "@/lib/user-notify";
import { deletePushSubscription, savePushSubscription, type PushSubscriptionInput } from "@/lib/webpush";

export type SubmitResult = { ok: true } | { ok: false; error: string };

async function asUser(fn: (userId: string) => unknown, path = "/wuensche"): Promise<SubmitResult> {
  const { user } = await requireUser();
  try {
    await fn(user.id);
  } catch (err) {
    return { ok: false, error: (err as Error).message };
  }
  revalidatePath(path, "layout");
  return { ok: true };
}

export async function submitWish(input: { title: string; description: string; module: string }): Promise<SubmitResult> {
  return asUser((id) => submitRequest(id, input));
}

export async function answerWish(requestId: string, text: string): Promise<SubmitResult> {
  return asUser((id) => answerRequest(id, String(requestId), String(text ?? "")));
}

export async function closeWish(requestId: string): Promise<SubmitResult> {
  return asUser((id) => closeRequest(id, String(requestId)));
}

export async function setNotifications(on: boolean): Promise<SubmitResult> {
  return asUser((id) => (on ? enableUserNtfy(id) : disableUserNtfy(id)));
}

export async function saveBrowserPush(sub: PushSubscriptionInput): Promise<SubmitResult> {
  return asUser((id) => savePushSubscription(id, sub));
}

export async function removeBrowserPush(endpoint: string): Promise<SubmitResult> {
  return asUser((id) => deletePushSubscription(id, String(endpoint)));
}
