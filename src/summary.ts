import type { PullRequest } from "./types.ts";

export type StatusCount<Status extends string = string> = {
  status: Status;
  count: number;
};

export type AuthorCount = {
  author: string;
  count: number;
};

export type PullRequestSummary<Status extends string = string> = {
  total: number;
  byStatus: readonly StatusCount<Status>[];
  byAuthor: readonly AuthorCount[];
};

/**
 * Counts rows already loaded. No network.
 * `statusOf` maps a row to a status key, so open/draft can be replaced with
 * another set of keys without rewriting the totals. `statuses` is the display
 * order: a listed key stays at zero when unused, and a key outside the list
 * is still counted. Every row is included; this does not apply a filter.
 */
export function summarizePullRequests<Status extends string>(
  pullRequests: readonly PullRequest[],
  statusOf: (pullRequest: PullRequest) => Status,
  statuses: readonly Status[],
): PullRequestSummary<Status> {
  const statusCounts = new Map<Status, number>();
  const statusOrder: Status[] = [];
  for (const status of statuses) {
    if (statusCounts.has(status)) continue;
    statusCounts.set(status, 0);
    statusOrder.push(status);
  }

  const authorCounts = new Map<string, number>();
  for (const pullRequest of pullRequests) {
    const status = statusOf(pullRequest);
    if (!statusCounts.has(status)) statusOrder.push(status);
    statusCounts.set(status, (statusCounts.get(status) ?? 0) + 1);
    authorCounts.set(pullRequest.author, (authorCounts.get(pullRequest.author) ?? 0) + 1);
  }

  const byAuthor = [...authorCounts.entries()]
    .map(([author, count]) => ({ author, count }))
    .sort((a, b) => b.count - a.count || a.author.localeCompare(b.author, "en"));

  return {
    total: pullRequests.length,
    byStatus: statusOrder.map((status) => ({
      status,
      count: statusCounts.get(status) ?? 0,
    })),
    byAuthor,
  };
}
