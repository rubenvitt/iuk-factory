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
};

export async function renderJob(job: JobRow): Promise<RenderedJob> {
  const role = roleOf(job.kind);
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
  };
}
