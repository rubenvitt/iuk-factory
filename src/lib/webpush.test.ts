import { createDecipheriv, createECDH, createPublicKey, hkdfSync, randomBytes, verify } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDb, openTestDb, setDbForTests } from "./db";
import { pushSubscriptions, requests, users } from "./db/schema";
import { notifyRequester } from "./user-notify";
import { checkEndpoint, encryptPayload, savePushSubscription, sendWebPushToUser, vapidAuthorization, vapidKeys } from "./webpush";

beforeEach(() => {
  vi.stubEnv("FACTORY_SECRET_KEY", Buffer.alloc(32, 7).toString("base64"));
  setDbForTests(openTestDb());
  getDb().insert(users).values({ id: "u1", email: "u1@x", name: "u1" }).run();
});
afterEach(() => {
  setDbForTests(undefined);
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

/** A browser: its key pair and auth secret, and the receiving side of RFC 8291. */
function browser() {
  const ecdh = createECDH("prime256v1");
  ecdh.generateKeys();
  const auth = randomBytes(16);
  const keys = { p256dh: ecdh.getPublicKey().toString("base64url"), auth: auth.toString("base64url") };
  const decrypt = (msg: Buffer) => {
    const salt = msg.subarray(0, 16);
    const idlen = msg[20];
    const asPublic = msg.subarray(21, 21 + idlen);
    const ct = msg.subarray(21 + idlen);
    const secret = ecdh.computeSecret(asPublic);
    const info = Buffer.concat([Buffer.from("WebPush: info\0"), ecdh.getPublicKey(), asPublic]);
    const ikm = Buffer.from(hkdfSync("sha256", secret, auth, info, 32));
    const cek = Buffer.from(hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: aes128gcm\0"), 16));
    const nonce = Buffer.from(hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: nonce\0"), 12));
    const d = createDecipheriv("aes-128-gcm", cek, nonce);
    d.setAuthTag(ct.subarray(ct.length - 16));
    const out = Buffer.concat([d.update(ct.subarray(0, ct.length - 16)), d.final()]);
    expect(out.at(-1)).toBe(2);
    return out.subarray(0, -1).toString("utf8");
  };
  return { keys, decrypt };
}

describe("encryption", () => {
  it("the browser can decrypt the record (RFC 8291)", () => {
    const b = browser();
    const msg = encryptPayload(Buffer.from('{"title":"Wunsch „Filter“"}'), b.keys.p256dh, b.keys.auth);
    expect(msg.readUInt32BE(16)).toBe(4096);
    expect(b.decrypt(msg)).toBe('{"title":"Wunsch „Filter“"}');
  });

  it("rejects broken keys", () => {
    expect(() => encryptPayload(Buffer.from("x"), "AAAA", "AAAA")).toThrow(/Schlüssel/);
  });
});

describe("VAPID", () => {
  it("keys are made once and the JWT verifies with the public key", () => {
    const { publicKey } = vapidKeys();
    expect(vapidKeys().publicKey).toBe(publicKey);
    const auth = vapidAuthorization("https://fcm.googleapis.com/fcm/send/abc", 1_000_000_000_000);
    const [, jwt, k] = /^vapid t=([^,]+), k=(.+)$/.exec(auth)!;
    expect(k).toBe(publicKey);
    const [h, c, s] = jwt.split(".");
    expect(JSON.parse(Buffer.from(c, "base64url").toString())).toMatchObject({ aud: "https://fcm.googleapis.com", exp: 1_000_000_000 + 43_200 });
    const raw = Buffer.from(publicKey, "base64url");
    const key = createPublicKey({ key: { kty: "EC", crv: "P-256", x: raw.subarray(1, 33).toString("base64url"), y: raw.subarray(33).toString("base64url") }, format: "jwk" });
    expect(verify("sha256", Buffer.from(`${h}.${c}`), { key, dsaEncoding: "ieee-p1363" }, Buffer.from(s, "base64url"))).toBe(true);
  });
});

describe("subscriptions", () => {
  it("only https endpoints on a named host", () => {
    for (const bad of ["http://push.example.org/x", "https://127.0.0.1/x", "https://localhost/x", "https://[::1]/x", "https://intern/x", "kaputt"])
      expect(() => checkEndpoint(bad)).toThrow("Ungültige Push-Adresse.");
    expect(() => checkEndpoint("https://updates.push.services.mozilla.com/wpush/v2/abc")).not.toThrow();
  });

  it("sends to every browser of the user and drops gone ones", async () => {
    const a = browser();
    const b = browser();
    savePushSubscription("u1", { endpoint: "https://push.example.org/a", keys: a.keys });
    savePushSubscription("u1", { endpoint: "https://push.example.org/b", keys: b.keys });
    const fetchMock = vi.fn(async (url: string) => new Response(null, { status: url.endsWith("/a") ? 201 : 410 }));
    vi.stubGlobal("fetch", fetchMock);
    await sendWebPushToUser("u1", { title: "T", body: "B", url: "/wuensche/r1" });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect((init.headers as Record<string, string>)["Content-Encoding"]).toBe("aes128gcm");
    expect(JSON.parse(a.decrypt(Buffer.from(init.body as Uint8Array)))).toEqual({ title: "T", body: "B", url: "/wuensche/r1" });
    expect(getDb().select().from(pushSubscriptions).all().map((s) => s.endpoint)).toEqual(["https://push.example.org/a"]);
  });

  it("a re-subscribed endpoint moves to the new account", () => {
    const a = browser();
    getDb().insert(users).values({ id: "u2", email: "u2@x", name: "u2" }).run();
    savePushSubscription("u1", { endpoint: "https://push.example.org/a", keys: a.keys });
    savePushSubscription("u2", { endpoint: "https://push.example.org/a", keys: a.keys });
    expect(getDb().select().from(pushSubscriptions).all()).toMatchObject([{ userId: "u2" }]);
  });

  it("request updates go to the browser even without ntfy", async () => {
    const a = browser();
    savePushSubscription("u1", { endpoint: "https://push.example.org/a", keys: a.keys });
    getDb().insert(requests).values({ id: "r1", userId: "u1", title: "Filter", description: "d", createdAt: 0, weekKey: "w" }).run();
    const fetchMock = vi.fn(async () => new Response(null, { status: 201 }));
    vi.stubGlobal("fetch", fetchMock);
    await notifyRequester("r1", "Rückfrage: Welche Spalte?");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(JSON.parse(a.decrypt(Buffer.from(init.body as Uint8Array)))).toEqual({
      title: "Wunsch „Filter“",
      body: "Rückfrage: Welche Spalte?",
      url: "/wuensche/r1",
    });
  });
});
