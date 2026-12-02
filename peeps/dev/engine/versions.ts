// the "which version" list: latest, then fixes people have open, in plain words.

import type { BranchInfo } from "./git.ts";

export interface PullRequest {
  readonly number: number;
  readonly title: string;
  readonly branch: string;
}

export interface Version {
  readonly branch: string;
  readonly label: string;
  readonly detail: string;
}

export function ago(date: number, now = Date.now()): string {
  const minutes = Math.max(0, Math.round((now - date) / 60_000));
  if (minutes < 1) return "just now";
  if (minutes < 60) return minutes === 1 ? "1 minute ago" : `${minutes} minutes ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return hours === 1 ? "1 hour ago" : `${hours} hours ago`;
  const days = Math.round(hours / 24);
  return days === 1 ? "1 day ago" : `${days} days ago`;
}

/** Only pull requests from branches of the fork itself: anyone can open one from elsewhere. */
export function parsePullRequests(json: unknown, repository: string): PullRequest[] {
  if (!Array.isArray(json)) return [];
  return json.flatMap((entry) => {
    const pull = entry as {
      number?: unknown;
      title?: unknown;
      head?: { ref?: unknown; repo?: { full_name?: unknown } | null };
    };
    const from = pull.head?.repo?.full_name;
    const ok =
      typeof pull.number === "number" &&
      typeof pull.title === "string" &&
      typeof pull.head?.ref === "string" &&
      typeof from === "string" &&
      from.toLowerCase() === repository.toLowerCase();
    if (!ok) return [];
    return [{ number: pull.number, title: pull.title, branch: pull.head.ref } as PullRequest];
  });
}

export async function fetchPullRequests(repository: string): Promise<PullRequest[]> {
  try {
    const response = await fetch(
      `https://api.github.com/repos/${repository}/pulls?state=open&per_page=50`,
      {
        headers: { accept: "application/vnd.github+json", "user-agent": "peeps-dev" },
        signal: AbortSignal.timeout(8_000),
      },
    );
    return response.ok ? parsePullRequests(await response.json(), repository) : [];
  } catch {
    // the list still works from branch names alone
    return [];
  }
}

export function versionList(
  base: string,
  branches: readonly BranchInfo[],
  pulls: readonly PullRequest[],
  now = Date.now(),
): Version[] {
  const pullOf = new Map(pulls.map((pull) => [pull.branch, pull]));
  const fixes = branches.map((branch) => {
    const pull = pullOf.get(branch.branch);
    const changed = `changed ${ago(branch.date, now)}`;
    return {
      pull,
      date: branch.date,
      version: {
        branch: branch.branch,
        label: pull ? `Try a fix: ${pull.title}` : `Try a branch: ${branch.branch}`,
        detail: pull ? `${changed}, pull request ${pull.number}` : `${changed}: ${branch.subject}`,
      },
    };
  });
  fixes.sort((a, b) => Number(Boolean(b.pull)) - Number(Boolean(a.pull)) || b.date - a.date);
  return [
    { branch: base, label: "Latest (automatic)", detail: "What everyone gets next" },
    ...fixes.map((fix) => fix.version),
  ];
}
