import type { PullRequest } from "./types.ts";

/**
 * Legacy open/draft label. Unused on screen.
 * The screen uses `reviewStatusOf` and `REVIEW_STATUSES` from reviewStatus.ts.
 * Kept as an example status function for the existing tests.
 */
export type ListStatus = "open" | "draft";

/** Keys `listStatus` returns, for those tests. The on-screen menu is `REVIEW_STATUSES`. */
export const LIST_STATUSES: readonly ListStatus[] = ["open", "draft"];

export function listStatus(pullRequest: PullRequest): ListStatus {
  return pullRequest.draft ? "draft" : "open";
}
