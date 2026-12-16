import { getSetting } from "@/lib/settings";
import { gh, ghGraphql } from "./app";

export type BumpLevel = "patch" | "minor" | "major";

// optional commit-message prefix as configured in dependabot.yml, e.g. `build(deps):` or `chore(deps-dev):`
const TITLE = /^(?:[a-z]+(?:\([\w-]+\))?:\s*)?bump (\S+) from (\S+) to (\S+?)(?: in \S+)?$/i;

/** 1 to 3 numeric parts with optional `v`; anything else (prereleases like `-beta.1`, `a2`, build metadata) is null. */
function release(v: string): number[] | null {
  const m = /^v?(\d+)(?:\.(\d+))?(?:\.(\d+))?$/.exec(v);
  return m ? [m[1], m[2], m[3]].map((p) => Number(p ?? 0)) : null;
}

const prerelease = (v: string) => /^v?\d/.test(v) && !release(v);

/**
 * Version jump of a single-dependency Dependabot title. In 0.x a minor jump counts as major, in 0.0.x a patch jump.
 * Prereleases count as major. Group updates, other titles, downgrades and no-ops give null (never auto-merged).
 */
export function bumpLevel(title: string): BumpLevel | null {
  const m = TITLE.exec(title.trim());
  if (!m) return null;
  const [, , fromRaw, toRaw] = m;
  if (prerelease(fromRaw) || prerelease(toRaw)) return "major";
  const [from, to] = [release(fromRaw), release(toRaw)];
  if (!from || !to) return null;
  const i = from.findIndex((n, k) => n !== to[k]);
  if (i === -1 || to[i] < from[i]) return null;
  // the first non-zero part acts as major: 1 in 0.x, 2 in 0.0.x
  const lead = from.findIndex((n) => n !== 0);
  return i <= (lead === -1 ? 2 : lead) ? "major" : i === 1 ? "minor" : "patch";
}

type Pr = {
  state: string;
  title: string;
  node_id: string;
  user: { login: string };
  head: { sha: string };
  auto_merge: { enabled_by?: { login?: string } } | null;
};

/**
 * Turns off an auto-merge the factory armed for an earlier head (a rebase drops the approval, a later human
 * approval would then merge a PR the new review advised against). A human's own auto-merge stays.
 */
async function disarm(repo: string, number: number): Promise<string> {
  const pr = await gh<Pr>(`/repos/${repo}/pulls/${number}`);
  if (pr.state !== "open" || pr.auto_merge?.enabled_by?.login !== `${getSetting("github_app_slug")}[bot]`) return "";
  await ghGraphql(repo, `mutation($id: ID!) { disablePullRequestAutoMerge(input: { pullRequestId: $id }) { clientMutationId } }`, {
    id: pr.node_id,
  });
  return "Auto-Merge wieder deaktiviert.";
}

/** Marker of this job's approval, so a replayed hook does not approve twice. */
const approvalBody = (jobId: string) => `Geprüft von der IUK-Factory (Job ${jobId}); Auto-Merge nach erfolgreichem Test.`;

/**
 * Enables GitHub auto-merge for a Dependabot PR the review agent recommended, if every gate holds; returns the
 * sentence for the job summary, or "" when auto-merge was never on the table. Throws on GitHub errors.
 */
export async function autoMerge(jobId: string, repo: string, number: number, headSha: string, verdict: unknown): Promise<string> {
  const mode = getSetting("automerge");
  if (repo !== getSetting("suite_repo") && repo !== getSetting("server_repo")) return "";
  if (verdict !== "merge" || (mode !== "patch" && mode !== "minor")) return disarm(repo, number);

  const pr = await gh<Pr>(`/repos/${repo}/pulls/${number}`);
  if (pr.state !== "open") return "Kein Auto-Merge: PR ist nicht mehr offen.";
  if (pr.user.login !== "dependabot[bot]") return "Kein Auto-Merge: PR stammt nicht von Dependabot.";
  if (pr.head.sha !== headSha) return "Kein Auto-Merge: PR hat seit der Prüfung neue Commits.";
  const level = bumpLevel(pr.title);
  if (!level) return "Kein Auto-Merge: Versionssprung nicht erkennbar.";
  if (level === "major") return "Kein Auto-Merge: Major-Update.";
  if (level === "minor" && mode === "patch") return "Kein Auto-Merge: Minor-Update, erlaubt sind nur Patch-Updates.";

  const reviews = await gh<{ state: string; body?: string }[]>(`/repos/${repo}/pulls/${number}/reviews?per_page=100`);
  if (reviews.some((r) => r.state === "APPROVED" && r.body === approvalBody(jobId))) return "Auto-Merge aktiviert.";

  // enable before approving: with the review still missing the PR is blocked, an already mergeable ("clean") PR
  // would make GitHub refuse auto-merge
  const enabledNow = !pr.auto_merge;
  if (enabledNow)
    await ghGraphql(
      repo,
      `mutation($id: ID!) { enablePullRequestAutoMerge(input: { pullRequestId: $id, mergeMethod: MERGE }) { clientMutationId } }`,
      { id: pr.node_id },
    );
  try {
    await gh(`/repos/${repo}/pulls/${number}/reviews`, {
      method: "POST",
      body: JSON.stringify({ event: "APPROVE", commit_id: headSha, body: approvalBody(jobId) }),
    });
  } catch (e) {
    // no approval, no auto-merge left behind that a human approval would trigger unnoticed
    if (enabledNow)
      await ghGraphql(repo, `mutation($id: ID!) { disablePullRequestAutoMerge(input: { pullRequestId: $id }) { clientMutationId } }`, {
        id: pr.node_id,
      }).catch(() => {});
    throw e;
  }
  return "Auto-Merge aktiviert.";
}
