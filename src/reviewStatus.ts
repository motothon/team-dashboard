import type { PullRequest } from "./types.ts";

/**
 * Four list statuses. #3 (filters) and #5 (counts) should import this type
 * and call `listedStatusOf` on rows from `loadDashboardPullRequests`.
 *
 * Precedence follows the issue rules, applied to each reviewer's latest decisive
 * review: merged, then any `CHANGES_REQUESTED`, then any `APPROVED`, otherwise waiting.
 * Decisive states are `APPROVED`, `CHANGES_REQUESTED`, and `DISMISSED`.
 * `COMMENTED` and `PENDING` do not change that reviewer's latest decision.
 * A latest `DISMISSED` counts as neither approval nor changes requested.
 */
export type ReviewStatus = "awaiting_review" | "changes_requested" | "approved" | "merged";

/** Filter menu and summary share this order: レビュー待ち・要修正・合格・マージ済み. */
export const REVIEW_STATUSES: readonly ReviewStatus[] = [
  "awaiting_review",
  "changes_requested",
  "approved",
  "merged",
];

export type PullRequestReview = {
  id: number;
  reviewer: string;
  state: string;
  submittedAt: string;
};

export const REVIEW_STATUS_LABELS: Record<ReviewStatus, string> = {
  awaiting_review: "レビュー待ち",
  changes_requested: "要修正",
  approved: "合格",
  merged: "マージ済み",
};

export function reviewStatusLabel(status: ReviewStatus): string {
  return REVIEW_STATUS_LABELS[status];
}

export function isReviewStatus(value: unknown): value is ReviewStatus {
  return (REVIEW_STATUSES as readonly unknown[]).includes(value);
}

const DECISIVE_REVIEW_STATES = new Set(["APPROVED", "CHANGES_REQUESTED", "DISMISSED"]);

export function classifyReviewStatus(
  pullRequest: Pick<PullRequest, "merged">,
  reviews: readonly PullRequestReview[],
): ReviewStatus {
  if (pullRequest.merged) return "merged";

  const latest = new Map<string, PullRequestReview>();
  for (const review of reviews) {
    if (!review.reviewer || !DECISIVE_REVIEW_STATES.has(review.state)) continue;
    const current = latest.get(review.reviewer);
    if (!current || compareReviews(review, current) > 0) latest.set(review.reviewer, review);
  }

  let approved = false;
  for (const review of latest.values()) {
    if (review.state === "CHANGES_REQUESTED") return "changes_requested";
    if (review.state === "APPROVED") approved = true;
  }
  return approved ? "approved" : "awaiting_review";
}

/** Status of a row. Uses `reviews` when the loader attached them. */
export function reviewStatusOf(
  pullRequest: Pick<PullRequest, "merged"> & { reviews?: readonly PullRequestReview[] },
): ReviewStatus {
  return classifyReviewStatus(pullRequest, pullRequest.reviews ?? []);
}

/** What the screen shows. `"unfetched"` (状態未取得) is not a `ReviewStatus`, so no menu offers it. */
export type ListedStatus = ReviewStatus | "unfetched";

export const UNFETCHED_STATUS_LABEL = "状態未取得";

/** `status: null` means the loader did not get the reviews. A row without `status` is classified from `reviews`. */
export function listedStatusOf(
  pullRequest: Pick<PullRequest, "merged"> & {
    reviews?: readonly PullRequestReview[];
    status?: ReviewStatus | null;
  },
): ListedStatus {
  if (pullRequest.status === null) return "unfetched";
  if (pullRequest.status !== undefined) return pullRequest.status;
  return reviewStatusOf(pullRequest);
}

export function listedStatusLabel(status: ListedStatus): string {
  return status === "unfetched" ? UNFETCHED_STATUS_LABEL : reviewStatusLabel(status);
}

function compareReviews(a: PullRequestReview, b: PullRequestReview): number {
  if (a.submittedAt !== b.submittedAt) {
    if (!a.submittedAt) return -1;
    if (!b.submittedAt) return 1;
    return a.submittedAt < b.submittedAt ? -1 : 1;
  }
  return a.id - b.id;
}
