import { sign } from "node:crypto";
import { getSetting, isSet } from "@/lib/settings";

const GITHUB_TIMEOUT_MS = 30_000;
const API = "https://api.github.com";
const HEADERS = { Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28" };

const b64url = (v: object) => Buffer.from(JSON.stringify(v)).toString("base64url");

/** RS256 app JWT; `now` in ms. iat is backdated 60 s against clock skew, lifetime stays under GitHub's 10 min. */
export function appJwt(now = Date.now()): string {
  const s = Math.floor(now / 1000);
  const unsigned = `${b64url({ alg: "RS256", typ: "JWT" })}.${b64url({ iat: s - 60, exp: s + 540, iss: getSetting("github_app_id") })}`;
  return `${unsigned}.${sign("RSA-SHA256", Buffer.from(unsigned), getSetting("github_app_private_key")).toString("base64url")}`;
}

export function isInstalled(): boolean {
  return isSet("github_app_id").set && isSet("github_app_private_key").set && isSet("github_installation_id").set;
}

async function failure(res: Response): Promise<Error> {
  const text = await res.text().catch(() => "");
  let message = text;
  try {
    message = (JSON.parse(text) as { message?: string }).message ?? text;
  } catch {}
  return new Error(`GitHub ${res.status}: ${message}`);
}

const tokenCache = new Map<string, { token: string; expiresAt: number }>();

/** Drops cached tokens, e.g. after the app was replaced. */
export function resetTokenCache(): void {
  tokenCache.clear();
}

/** Installation token, optionally narrowed to one repo and permissions; cached until 5 min before expiry. */
export async function installationToken(opts: { repo?: string; permissions?: Record<string, string> } = {}): Promise<string> {
  const installation = getSetting("github_installation_id");
  const key = `${installation}|${opts.repo ?? ""}|${JSON.stringify(opts.permissions ?? {})}`;
  const hit = tokenCache.get(key);
  if (hit && hit.expiresAt - 5 * 60_000 > Date.now()) return hit.token;

  const body: Record<string, unknown> = {};
  if (opts.repo) body.repositories = [opts.repo.split("/")[1]]; // the API takes repo names without owner
  if (opts.permissions) body.permissions = opts.permissions;
  const res = await fetch(`${API}/app/installations/${installation}/access_tokens`, {
    signal: AbortSignal.timeout(GITHUB_TIMEOUT_MS),
    method: "POST",
    headers: { ...HEADERS, Authorization: `Bearer ${appJwt()}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw await failure(res);
  const { token, expires_at } = (await res.json()) as { token: string; expires_at: string };
  tokenCache.set(key, { token, expiresAt: Date.parse(expires_at) });
  return token;
}

/** Read-only token for exactly one repo: the only kind of GitHub token a worker ever gets. */
export function cloneTokenFor(repo: string): Promise<string> {
  return installationToken({ repo, permissions: { contents: "read" } });
}

/**
 * GitHub REST call; for `/repos/<owner>/<name>/…` paths the token is narrowed to that repo and `permissions`
 * (default: pull requests and issues, no contents). Throws `GitHub <status>: <message>` on failure.
 */
export async function gh<T = unknown>(
  path: string,
  init: RequestInit = {},
  permissions: Record<string, string> = { pull_requests: "write", issues: "write" },
): Promise<T> {
  const repo = /^\/repos\/([^/]+\/[^/]+)\//.exec(path)?.[1];
  const token = await installationToken(repo ? { repo, permissions } : {});
  const res = await fetch(`${API}${path}`, {
    // a hanging GitHub must not stall the scheduler or a finish hook
    signal: AbortSignal.timeout(GITHUB_TIMEOUT_MS),
    ...init,
    headers: { ...HEADERS, Authorization: `Bearer ${token}`, "Content-Type": "application/json", ...init.headers },
  });
  if (!res.ok) throw await failure(res);
  return (res.status === 204 ? null : await res.json()) as T;
}

export async function commentOnPr(repo: string, number: number, body: string): Promise<void> {
  await gh(`/repos/${repo}/issues/${number}/comments`, { method: "POST", body: JSON.stringify({ body }) });
}

/** GitHub GraphQL call with a token narrowed to `repo`; GraphQL reports errors with HTTP 200, so those throw too. */
export async function ghGraphql<T = unknown>(repo: string, query: string, variables: Record<string, unknown>): Promise<T> {
  const token = await installationToken({ repo, permissions: { contents: "write", pull_requests: "write" } });
  const res = await fetch(`${API}/graphql`, {
    signal: AbortSignal.timeout(GITHUB_TIMEOUT_MS),
    method: "POST",
    headers: { ...HEADERS, Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ query, variables }),
  });
  if (!res.ok) throw await failure(res);
  const json = (await res.json()) as { data?: T; errors?: { message: string }[] };
  if (json.errors?.length) throw new Error(`GitHub GraphQL: ${json.errors.map((e) => e.message).join("; ")}`);
  return json.data as T;
}
