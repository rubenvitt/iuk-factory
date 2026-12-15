// iuk-suite sets its Auth.js cookies for all of .iuk-ue.de under the default names; ours must differ.
const COOKIE_OPTIONS = { httpOnly: true, sameSite: "lax" as const, path: "/", secure: true };

export function factoryCookies() {
  const names = {
    sessionToken: "__Secure-factory.session-token",
    callbackUrl: "__Secure-factory.callback-url",
    csrfToken: "__Host-factory.csrf-token",
    pkceCodeVerifier: "__Secure-factory.pkce.code_verifier",
    state: "__Secure-factory.state",
    nonce: "__Secure-factory.nonce",
  };
  return Object.fromEntries(Object.entries(names).map(([k, name]) => [k, { name, options: COOKIE_OPTIONS }]));
}
