import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

function key(): Buffer {
  const b64 = process.env.FACTORY_SECRET_KEY;
  if (!b64) throw new Error("FACTORY_SECRET_KEY fehlt");
  const k = Buffer.from(b64, "base64");
  if (k.length !== 32) throw new Error("FACTORY_SECRET_KEY muss 32 Bytes (base64) sein");
  return k;
}

export function encrypt(plain: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key(), iv);
  const ct = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return ["v1", iv.toString("base64"), c.getAuthTag().toString("base64"), ct.toString("base64")].join(":");
}

export function decrypt(box: string): string {
  const [v, iv, tag, ct] = box.split(":");
  if (v !== "v1" || !iv || !tag || ct === undefined) throw new Error("Ungültiges Format");
  const d = createDecipheriv("aes-256-gcm", key(), Buffer.from(iv, "base64"));
  d.setAuthTag(Buffer.from(tag, "base64"));
  return Buffer.concat([d.update(Buffer.from(ct, "base64")), d.final()]).toString("utf8");
}
