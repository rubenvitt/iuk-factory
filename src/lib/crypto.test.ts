import { randomBytes } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { decrypt, encrypt } from "./crypto";

describe("crypto", () => {
  beforeEach(() => {
    process.env.FACTORY_SECRET_KEY = randomBytes(32).toString("base64");
  });
  afterEach(() => {
    delete process.env.FACTORY_SECRET_KEY;
  });

  it("Roundtrip", () => {
    const box = encrypt("geheim äöü");
    expect(box).toMatch(/^v1:/);
    expect(decrypt(box)).toBe("geheim äöü");
  });

  it("manipulierter Chiffretext wirft", () => {
    const [v, iv, tag, ct] = encrypt("geheim").split(":");
    const bad = Buffer.from(ct, "base64");
    bad[0] ^= 1;
    expect(() => decrypt([v, iv, tag, bad.toString("base64")].join(":"))).toThrow();
  });

  it("fehlender Schlüssel wirft", () => {
    delete process.env.FACTORY_SECRET_KEY;
    expect(() => encrypt("x")).toThrow("FACTORY_SECRET_KEY fehlt");
  });
});
