import { createVerify, generateKeyPairSync, randomBytes } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openTestDb, setDbForTests } from "@/lib/db";
import { getSetting, setSetting } from "@/lib/settings";
import { appJwt, installationToken, resetTokenCache } from "./app";
import { buildManifest, installUrl, startManifestFlow } from "./manifest";

vi.mock("@/auth", () => ({ requireAdmin: vi.fn().mockResolvedValue({ user: { id: "admin" }, role: "admin" }) }));

const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const pem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();

beforeEach(() => {
  process.env.FACTORY_SECRET_KEY = randomBytes(32).toString("base64");
  process.env.AUTH_URL = "https://factory.example";
  setDbForTests(openTestDb());
  resetTokenCache();
  setSetting("github_app_id", "4711");
  setSetting("github_app_private_key", pem);
  setSetting("github_installation_id", "99");
});
afterEach(() => {
  setDbForTests(undefined);
  vi.unstubAllGlobals();
  delete process.env.FACTORY_SECRET_KEY;
  delete process.env.AUTH_URL;
});

describe("appJwt", () => {
  it("appJwt verifies with the public key", () => {
    const now = 1_800_000_000_000;
    const [h, p, s] = appJwt(now).split(".");
    expect(createVerify("RSA-SHA256").update(`${h}.${p}`).verify(publicKey, Buffer.from(s, "base64url"))).toBe(true);
    expect(JSON.parse(Buffer.from(h, "base64url").toString())).toEqual({ alg: "RS256", typ: "JWT" });
    expect(JSON.parse(Buffer.from(p, "base64url").toString())).toEqual({ iat: 1_800_000_000 - 60, exp: 1_800_000_000 + 540, iss: "4711" });
  });
});

describe("installationToken", () => {
  it("scopes to the repo name and caches per repo and permissions", async () => {
    const fetchMock = vi.fn().mockImplementation(async () =>
      Response.json({ token: "ghs_x", expires_at: new Date(Date.now() + 3_600_000).toISOString() }, { status: 201 }),
    );
    vi.stubGlobal("fetch", fetchMock);
    expect(await installationToken({ repo: "o/r", permissions: { contents: "read" } })).toBe("ghs_x");
    await installationToken({ repo: "o/r", permissions: { contents: "read" } });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://api.github.com/app/installations/99/access_tokens");
    expect(JSON.parse(init.body)).toEqual({ repositories: ["r"], permissions: { contents: "read" } });
    await installationToken({ repo: "o/r", permissions: { contents: "write" } });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

describe("manifest", () => {
  it("manifest has no workflows permission and correct callback urls", () => {
    const m = buildManifest("https://factory.example") as Record<string, unknown> & { default_permissions: Record<string, string> };
    expect(m.name).toMatch(/^iuk-factory-[0-9a-f]{4}$/);
    expect(m.redirect_url).toBe("https://factory.example/api/github/manifest/callback");
    expect(m.setup_url).toBe("https://factory.example/api/github/install/callback");
    expect(m.hook_attributes).toEqual({ url: "https://factory.example/api/github/webhook", active: false });
    expect(m.public).toBe(false);
    expect(m.default_permissions).not.toHaveProperty("workflows");
    expect(m.default_permissions.contents).toBe("write");
  });

  it("startManifestFlow stores the state it puts into the form action", () => {
    const { action, manifest } = startManifestFlow();
    const state = new URL(action).searchParams.get("state");
    expect(action.startsWith("https://github.com/settings/apps/new?state=")).toBe(true);
    expect(state).toBe(getSetting("github_manifest_state"));
    expect(JSON.parse(manifest).url).toBe("https://factory.example");
  });

  it("manifest callback rejects wrong state", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    startManifestFlow();
    const { GET } = await import("@/app/api/github/manifest/callback/route");
    const res = await GET(new Request("https://factory.example/api/github/manifest/callback?code=abc&state=falsch"));
    expect(res.status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("manifest callback stores the app and sends the admin to the installation", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      Response.json({ id: 123, slug: "iuk-factory-abcd", pem: "PEM", client_id: "cid", client_secret: "cs", webhook_secret: null }, { status: 201 }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const { action } = startManifestFlow();
    const state = new URL(action).searchParams.get("state");
    const { GET } = await import("@/app/api/github/manifest/callback/route");
    const res = await GET(new Request(`https://factory.example/api/github/manifest/callback?code=abc&state=${state}`));
    expect(res.status).toBe(302);
    const location = new URL(res.headers.get("location")!);
    expect(`${location.origin}${location.pathname}`).toBe("https://github.com/apps/iuk-factory-abcd/installations/new");
    expect(location.searchParams.get("state")).toBe(getSetting("github_install_state"));
    expect(fetchMock.mock.calls[0][0]).toBe("https://api.github.com/app-manifests/abc/conversions");
    expect(getSetting("github_app_id")).toBe("123");
    expect(getSetting("github_app_private_key")).toBe("PEM");
    expect(getSetting("github_client_secret")).toBe("cs");
    expect(getSetting("github_manifest_state")).toBe("");
  });

  it("install callback stores the installation id once per state", async () => {
    const state = new URL(installUrl("iuk-factory-abcd")).searchParams.get("state");
    const { GET } = await import("@/app/api/github/install/callback/route");
    const url = (id: string, st: string | null) => `https://intern:3000/api/github/install/callback?installation_id=${id}&setup_action=install&state=${st}`;
    expect((await GET(new Request(url("5x", state)))).status).toBe(400);
    expect((await GET(new Request(url("555", "falsch")))).status).toBe(400);
    expect(getSetting("github_installation_id")).toBe("99");
    const res = await GET(new Request(url("555", state)));
    expect(res.headers.get("location")).toBe("https://factory.example/admin/einstellungen");
    expect(getSetting("github_installation_id")).toBe("555");
    expect((await GET(new Request(url("777", state)))).status).toBe(400);
    expect(getSetting("github_installation_id")).toBe("555");
  });

  it("gh narrows the token to the repo of the path", async () => {
    const fetchMock = vi.fn(async (url: string) =>
      url.endsWith("/access_tokens")
        ? Response.json({ token: "ghs_x", expires_at: new Date(Date.now() + 3_600_000).toISOString() }, { status: 201 })
        : Response.json({}, { status: 201 }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const { commentOnPr } = await import("./app");
    await commentOnPr("o/r", 3, "Hallo");
    const tokenCall = fetchMock.mock.calls.find(([u]) => u.endsWith("/access_tokens")) as unknown as [string, RequestInit];
    expect(JSON.parse(String(tokenCall[1].body))).toEqual({ repositories: ["r"], permissions: { pull_requests: "write", issues: "write" } });
  });
});
