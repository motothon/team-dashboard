import {
  fetchOpenPullRequests,
  fetchPullRequestReviews,
  fetchRecentMergedPullRequests,
} from "./github.ts";
import type { PullRequestReview } from "./reviewStatus.ts";
import type { PullRequest } from "./types.ts";

export type DashboardPullRequest = PullRequest & {
  reviews: readonly PullRequestReview[];
};

/**
 * Open pull requests, plus up to 10 recently merged ones.
 * Review requests run only for open pulls that are not already merged.
 */
export async function loadDashboardPullRequests(
  repository: string,
): Promise<DashboardPullRequest[]> {
  const [open, merged] = await Promise.all([
    fetchOpenPullRequests(repository),
    fetchRecentMergedPullRequests(repository),
  ]);

  const openNumbers = new Set(open.map((pullRequest) => pullRequest.number));
  const reviewTargets = open.filter((pullRequest) => !pullRequest.merged);
  const reviewLists = await Promise.all(
    reviewTargets.map((pullRequest) => fetchPullRequestReviews(repository, pullRequest.number)),
  );
  const reviewsByNumber = new Map(
    reviewTargets.map(
      (pullRequest, index) => [pullRequest.number, reviewLists[index] ?? []] as const,
    ),
  );

  const rows: DashboardPullRequest[] = open.map((pullRequest) => ({
    ...pullRequest,
    reviews: reviewsByNumber.get(pullRequest.number) ?? [],
  }));

  for (const pullRequest of merged) {
    if (openNumbers.has(pullRequest.number)) continue;
    rows.push({ ...pullRequest, reviews: [] });
  }
  return rows;
}
