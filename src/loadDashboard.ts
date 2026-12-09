import {
  fetchOpenPullRequests,
  fetchPullRequestReviews,
  fetchRecentMergedPullRequests,
  GitHubRequestError,
  type RateLimit,
  type RateLimitLog,
} from "./github.ts";
import {
  type CachedReviewStatus,
  readReviewStatusCache,
  writeReviewStatusCache,
} from "./reviewCache.ts";
import { classifyReviewStatus, type PullRequestReview, type ReviewStatus } from "./reviewStatus.ts";
import type { PullRequest } from "./types.ts";

export type DashboardPullRequest = PullRequest & {
  reviews: readonly PullRequestReview[];
  /** null is 状態未取得: the reviews were not loaded. */
  status: ReviewStatus | null;
};

/**
 * "unfetched": the open list finished with remaining 0 before any list was on
 * screen, this repository had no cached review status, and the closed list was
 * not requested. Every row is then an open pull with status null.
 */
export type ClosedList = "fetched" | "unfetched";

export type DashboardLoad = {
  pullRequests: DashboardPullRequest[];
  rateLimit: RateLimit | null;
  requestCount: number;
  hitRateLimit: boolean;
  closedList: ClosedList;
};

const REVIEW_CONCURRENCY = 4;
/** Left for the next display's closed list, which uses at most 2 pages. */
const CLOSED_PAGES_RESERVED = 2;

/**
 * Open pull requests, plus up to 10 recently merged ones.
 * Both lists are fetched first, except on a first display with no saved review
 * status, when the open list leaves no calls. Those open rows return 状態未取得
 * without the closed list. A later refresh keeps the #15 failure so the screen
 * can leave the list already shown, even when the saved map is empty.
 * Review requests then run, newest `updatedAt` first, only for open pulls whose
 * cached status is stale, and only while the remaining count still covers the
 * next display's lists.
 */
export async function loadDashboardPullRequests(
  repository: string,
  options?: { hasDisplayedList?: boolean },
): Promise<DashboardLoad> {
  const log: RateLimitLog = { requestCount: 0, rateLimit: null, maxRequests: Infinity };
  const open = await fetchOpenPullRequests(repository, log);
  const openPages = log.requestCount;
  let merged: PullRequest[];
  try {
    merged = await fetchRecentMergedPullRequests(repository, log);
  } catch (error) {
    const closedListSkipped =
      error instanceof GitHubRequestError &&
      error.kind === "rate_limit" &&
      log.requestCount === openPages &&
      log.rateLimit?.remaining === 0 &&
      !options?.hasDisplayedList &&
      readReviewStatusCache(repository).size === 0;
    if (!closedListSkipped) throw error;
    return {
      pullRequests: open.map((pullRequest) => ({ ...pullRequest, reviews: [], status: null })),
      rateLimit: log.rateLimit,
      requestCount: log.requestCount,
      hitRateLimit: false,
      closedList: "unfetched",
    };
  }
  if (log.rateLimit) {
    const reserved = openPages + CLOSED_PAGES_RESERVED;
    log.maxRequests = log.requestCount + Math.max(0, log.rateLimit.remaining - reserved);
  }

  const cache = readReviewStatusCache(repository);
  const statuses = new Map<number, ReviewStatus>();
  const reviewsByNumber = new Map<number, readonly PullRequestReview[]>();
  const queue: PullRequest[] = [];
  for (const pullRequest of open) {
    if (pullRequest.merged) continue;
    const cached = cache.get(pullRequest.number);
    if (cached?.updatedAt === pullRequest.updatedAt) statuses.set(pullRequest.number, cached.status);
    else queue.push(pullRequest);
  }
  queue.sort(newestFirst);

  let hitRateLimit = false;
  async function fetchQueuedReviews(): Promise<void> {
    for (let pullRequest = queue.shift(); pullRequest; pullRequest = queue.shift()) {
      try {
        const reviews = await fetchPullRequestReviews(repository, pullRequest.number, log);
        if (!reviews) continue;
        reviewsByNumber.set(pullRequest.number, reviews);
        statuses.set(pullRequest.number, classifyReviewStatus(pullRequest, reviews));
      } catch (error) {
        if (error instanceof GitHubRequestError && error.kind === "rate_limit") {
          hitRateLimit = true;
        } else if (!hitRateLimit) {
          log.maxRequests = 0;
          throw error;
        }
      }
    }
  }
  await Promise.all(Array.from({ length: REVIEW_CONCURRENCY }, fetchQueuedReviews));

  const openNumbers = new Set(open.map((pullRequest) => pullRequest.number));
  const known = new Map<number, CachedReviewStatus>();
  const rows: DashboardPullRequest[] = open.map((pullRequest) => {
    if (pullRequest.merged) return { ...pullRequest, reviews: [], status: "merged" };
    const status = statuses.get(pullRequest.number) ?? null;
    if (status) known.set(pullRequest.number, { updatedAt: pullRequest.updatedAt, status });
    return { ...pullRequest, reviews: reviewsByNumber.get(pullRequest.number) ?? [], status };
  });
  writeReviewStatusCache(repository, known);

  for (const pullRequest of merged) {
    if (openNumbers.has(pullRequest.number)) continue;
    rows.push({ ...pullRequest, reviews: [], status: "merged" });
  }
  return {
    pullRequests: rows,
    rateLimit: log.rateLimit,
    requestCount: log.requestCount,
    hitRateLimit,
    closedList: "fetched",
  };
}

function newestFirst(a: PullRequest, b: PullRequest): number {
  if (a.updatedAt !== b.updatedAt) return a.updatedAt < b.updatedAt ? 1 : -1;
  return a.number - b.number;
}
