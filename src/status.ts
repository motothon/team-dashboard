import type { PullRequest } from "./types.ts";

/**
 * Label shown in the list today (open / draft).
 * Later tasks can replace this function without changing the render entry point.
 */
export type ListStatus = "open" | "draft";

/** Keys `listStatus` can return, in menu order. Keep this list in step with that function. */
export const LIST_STATUSES: readonly ListStatus[] = ["open", "draft"];

export function listStatus(pullRequest: PullRequest): ListStatus {
  return pullRequest.draft ? "draft" : "open";
}
