import { describe, expect, it } from "vitest";
import { factoryCookies } from "./auth-cookies";

describe("factoryCookies", () => {
  it("never uses the default Auth.js names that iuk-suite sets for .iuk-ue.de", () => {
    const cookies = factoryCookies();
    for (const c of Object.values(cookies)) {
      expect(c.name).toMatch(/factory\./);
      expect(c.name).not.toMatch(/authjs\./);
      expect(c.options).toMatchObject({ secure: true, httpOnly: true });
      expect(c.options).not.toHaveProperty("domain");
    }
    expect(Object.keys(cookies)).toEqual(expect.arrayContaining(["sessionToken", "csrfToken", "state", "nonce", "pkceCodeVerifier", "callbackUrl"]));
  });
});
