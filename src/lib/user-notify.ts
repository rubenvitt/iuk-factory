import { randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import { getDb } from "./db";
import { requests, users } from "./db/schema";
import { sendNtfy } from "./ntfy";
import { getSetting } from "./settings";

// Topics on the user ntfy are world-readable: the random part is what keeps them private, so 128 bit.
export const newTopic = () => `${getSetting("user_ntfy_prefix")}${randomBytes(16).toString("base64url").replace(/[-_]/g, "x")}`;

export const topicUrl = (topic: string) => `${getSetting("user_ntfy_server").replace(/\/+$/, "")}/${topic}`;

/** Turns personal pushes on (keeps an existing topic) and returns the topic. */
export function enableUserNtfy(userId: string): string {
  const user = getDb().select({ topic: users.ntfyTopic }).from(users).where(eq(users.id, userId)).get();
  if (!user) throw new Error("Unbekannter Nutzer.");
  if (user.topic) return user.topic;
  const topic = newTopic();
  getDb().update(users).set({ ntfyTopic: topic }).where(eq(users.id, userId)).run();
  return topic;
}

export function disableUserNtfy(userId: string): void {
  getDb().update(users).set({ ntfyTopic: null }).where(eq(users.id, userId)).run();
}

const publicUrl = () => (process.env.AUTH_URL ?? "").replace(/\/+$/, "");

/**
 * Push to the requester's own topic, if they turned it on. Never throws: a lost push must not break a finish hook.
 * The text is the title of their own wish and a status, nothing about other people.
 */
export async function notifyRequester(requestId: string, text: string, retryDelayMs = 5_000): Promise<void> {
  try {
    const row = getDb()
      .select({ title: requests.title, topic: users.ntfyTopic })
      .from(requests)
      .innerJoin(users, eq(users.id, requests.userId))
      .where(eq(requests.id, requestId))
      .get();
    if (!row?.topic) return;
    const base = publicUrl();
    await sendNtfy(
      { title: `Wunsch „${row.title}“`, body: text, click: base ? `${base}/wuensche/${requestId}` : undefined },
      retryDelayMs,
      3,
      { url: topicUrl(row.topic), token: getSetting("user_ntfy_token") || undefined },
    );
  } catch (e) {
    console.error(`Nachricht zu Wunsch ${requestId} nicht zugestellt`, (e as Error).message);
  }
}
