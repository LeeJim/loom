import type { Draft, Issue } from "./contracts.js";
import type { GitHub } from "./github.js";

type TimelineEvent = {
  event: string;
  source?: { issue?: { number: number; repository_url: string; pull_request?: unknown } };
};
export type RelatedPull = {
  number: number; html_url: string; state: "open" | "closed"; body: string | null;
  merged: boolean;
  head: { sha: string; ref: string; repo: { full_name: string } | null };
  base: { ref: string };
};

export async function latestRelatedPull(github: Pick<GitHub, "repository" | "issuePath" | "pages" | "repo">, issue: Issue, recorded: Draft): Promise<RelatedPull> {
  const repository = `https://api.github.com/repos/${github.repository}`.toLowerCase();
  let latest = recorded.number;
  for await (const event of github.pages<TimelineEvent>(`${github.issuePath(issue)}/timeline`)) {
    const source = event.source?.issue;
    if (event.event === "cross-referenced" && source?.pull_request &&
        source.repository_url?.toLowerCase() === repository && Number.isSafeInteger(source.number)) {
      latest = Math.max(latest, source.number);
    }
  }
  return github.repo<RelatedPull>(`/pulls/${latest}`);
}
