// Web Push without a library: payload encryption per RFC 8291 (aes128gcm), sender identity per RFC 8292 (VAPID).
import { createCipheriv, createECDH, type ECDH, createPrivateKey, generateKeyPairSync, hkdfSync, randomBytes, sign } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { getDb, newId } from "./db";
import { pushSubscriptions } from "./db/schema";
import { getSetting, setSetting } from "./settings";

export type PushSubscriptionInput = { endpoint: string; keys: { p256dh: string; auth: string } };
export type PushMessage = { title: string; body: string; url?: string };

const b64u = (b: Buffer) => b.toString("base64url");
const RECORD_SIZE = 4096;
// shortcut: the push services accept any contact; this one is the factory's git identity
const SUBJECT = "mailto:factory@iuk-ue.de";

/** VAPID key pair, generated and stored (private key encrypted) on first use. */
export function vapidKeys(): { publicKey: string; privateKeyDer: string } {
  const pub = getSetting("vapid_public_key");
  const priv = getSetting("vapid_private_key");
  if (pub && priv) return { publicKey: pub, privateKeyDer: priv };
  const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const jwk = publicKey.export({ format: "jwk" });
  // uncompressed point 0x04 || x || y, as browsers expect for applicationServerKey
  const raw = Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x!, "base64url"), Buffer.from(jwk.y!, "base64url")]);
  const der = privateKey.export({ format: "der", type: "pkcs8" }).toString("base64");
  setSetting("vapid_private_key", der);
  setSetting("vapid_public_key", b64u(raw));
  return { publicKey: b64u(raw), privateKeyDer: der };
}

export function vapidAuthorization(endpoint: string, now = Date.now()): string {
  const { publicKey, privateKeyDer } = vapidKeys();
  const header = b64u(Buffer.from(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const claims = b64u(Buffer.from(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + 12 * 3600, sub: SUBJECT })));
  const key = createPrivateKey({ key: Buffer.from(privateKeyDer, "base64"), format: "der", type: "pkcs8" });
  const sig = sign("sha256", Buffer.from(`${header}.${claims}`), { key, dsaEncoding: "ieee-p1363" });
  return `vapid t=${header}.${claims}.${b64u(sig)}, k=${publicKey}`;
}

/** RFC 8291: one aes128gcm record for the subscription's keys. `local`/`salt` only for tests. */
export function encryptPayload(
  plain: Buffer,
  uaPublicB64: string,
  authB64: string,
  local?: ECDH,
  salt = randomBytes(16),
): Buffer {
  if (!local) {
    local = createECDH("prime256v1");
    local.generateKeys();
  }
  const uaPublic = Buffer.from(uaPublicB64, "base64url");
  const authSecret = Buffer.from(authB64, "base64url");
  if (uaPublic.length !== 65 || authSecret.length !== 16) throw new Error("Ungültige Push-Schlüssel");
  const asPublic = local.getPublicKey();
  const ecdh = local.computeSecret(uaPublic);
  const keyInfo = Buffer.concat([Buffer.from("WebPush: info\0"), uaPublic, asPublic]);
  const ikm = Buffer.from(hkdfSync("sha256", ecdh, authSecret, keyInfo, 32));
  const cek = Buffer.from(hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: aes128gcm\0"), 16));
  const nonce = Buffer.from(hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: nonce\0"), 12));
  if (plain.length + 1 + 16 > RECORD_SIZE) throw new Error("Push-Nachricht zu lang");
  const c = createCipheriv("aes-128-gcm", cek, nonce);
  // 0x02: padding delimiter of the last (only) record
  const body = Buffer.concat([c.update(Buffer.concat([plain, Buffer.from([2])])), c.final(), c.getAuthTag()]);
  const rs = Buffer.alloc(4);
  rs.writeUInt32BE(RECORD_SIZE);
  return Buffer.concat([salt, rs, Buffer.from([asPublic.length]), asPublic, body]);
}

/** Endpoints must be https on a public push service; never an internal address the server could be pointed at. */
export function checkEndpoint(endpoint: string): void {
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    throw new Error("Ungültige Push-Adresse.");
  }
  const host = url.hostname;
  const ip = /^[\d.]+$/.test(host) || host.includes(":") || host === "localhost" || !host.includes(".");
  if (url.protocol !== "https:" || ip || endpoint.length > 1000) throw new Error("Ungültige Push-Adresse.");
}

export function savePushSubscription(userId: string, sub: PushSubscriptionInput, now = Date.now()): void {
  checkEndpoint(sub.endpoint);
  const p256dh = String(sub.keys?.p256dh ?? "");
  const auth = String(sub.keys?.auth ?? "");
  if (Buffer.from(p256dh, "base64url").length !== 65 || Buffer.from(auth, "base64url").length !== 16) throw new Error("Ungültige Push-Schlüssel.");
  getDb()
    .insert(pushSubscriptions)
    .values({ id: newId(now), userId, endpoint: sub.endpoint, p256dh, auth, createdAt: now })
    // the browser decides the endpoint; a re-subscribe on the same browser (or another account there) takes it over
    .onConflictDoUpdate({ target: pushSubscriptions.endpoint, set: { userId, p256dh, auth, createdAt: now } })
    .run();
}

export function deletePushSubscription(userId: string, endpoint: string): void {
  getDb().delete(pushSubscriptions).where(and(eq(pushSubscriptions.userId, userId), eq(pushSubscriptions.endpoint, endpoint))).run();
}

export function hasPushSubscription(userId: string): boolean {
  return !!getDb().select({ id: pushSubscriptions.id }).from(pushSubscriptions).where(eq(pushSubscriptions.userId, userId)).get();
}

/** To every browser of the user; gone subscriptions (404/410) are dropped, other errors only logged. */
export async function sendWebPushToUser(userId: string, msg: PushMessage): Promise<void> {
  const subs = getDb().select().from(pushSubscriptions).where(eq(pushSubscriptions.userId, userId)).all();
  for (const s of subs) {
    try {
      const body = encryptPayload(Buffer.from(JSON.stringify(msg)), s.p256dh, s.auth);
      const res = await fetch(s.endpoint, {
        method: "POST",
        headers: {
          Authorization: vapidAuthorization(s.endpoint),
          "Content-Encoding": "aes128gcm",
          "Content-Type": "application/octet-stream",
          TTL: String(4 * 86_400),
          Urgency: "normal",
        },
        body: new Uint8Array(body),
        signal: AbortSignal.timeout(10_000),
      });
      if (res.status === 404 || res.status === 410) getDb().delete(pushSubscriptions).where(eq(pushSubscriptions.id, s.id)).run();
      else if (!res.ok) console.error(`Web Push an ${new URL(s.endpoint).host} abgelehnt: HTTP ${res.status}`);
    } catch (e) {
      console.error("Web Push fehlgeschlagen", (e as Error).message);
    }
  }
}
