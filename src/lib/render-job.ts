import { cloneTokenFor, isInstalled } from "./github/app";
import { branchSlug, jobRepo } from "./github/publish";
import { getSetting } from "./settings";
import type { JobRow } from "./jobs";
import { roleOf } from "./jobs";

export type RenderedJob = {
  id: string;
  kind: JobRow["kind"];
  payload: unknown;
  prompt: string;
  claude: { oauthToken: string; maxTurns: number; timeoutMin: number; settings: object };
  cloneToken?: string;
  repo?: string;
  branchSlug?: string;
};

export async function renderJob(job: JobRow): Promise<RenderedJob> {
  const role = roleOf(job.kind);
  const target: Pick<RenderedJob, "repo" | "branchSlug" | "cloneToken"> = {};
  if (role === "dev") {
    target.repo = jobRepo(job);
    target.branchSlug = branchSlug(job);
    // public repos clone anonymously; the private server repo gets a read-only token for this repo only
    if (target.repo === getSetting("server_repo") && isInstalled()) target.cloneToken = await cloneTokenFor(target.repo);
  }
  return {
    id: job.id,
    kind: job.kind,
    payload: JSON.parse(job.payload),
    prompt: getSetting(`prompt_${job.kind}`),
    claude: {
      oauthToken: getSetting("claude_oauth_token"),
      maxTurns: getSetting(`${role}_max_turns`),
      timeoutMin: getSetting(`${role}_timeout_min`),
      settings: {},
    },
    ...target,
  };
}
