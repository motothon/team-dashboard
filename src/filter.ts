import type { ClosedList } from "./loadDashboard.ts";
import { isReviewStatus, type ReviewStatus } from "./reviewStatus.ts";
import type { PullRequest } from "./types.ts";

/**
 * Filter loaded pull requests without calling the API.
 * `statusOf` is the row-to-key function. The screen passes `listedStatusOf`.
 * Criteria live here so a redraw keeps them.
 */

/** Shown wherever a pull request has no login. */
export const UNKNOWN_AUTHOR_LABEL = "（作成者不明）";

export function authorLabel(author: string): string {
  return author.length === 0 ? UNKNOWN_AUTHOR_LABEL : author;
}

/** Select value that means "every row". Not a GitHub login or a status key. */
export const ALL_VALUE = "*";

const AUTHOR_PREFIX = "user:";

export type FilterCriteria = {
  /** null means every review status. */
  status: ReviewStatus | null;
  /** null means every author. */
  author: string | null;
};

export type FilterOption = {
  value: string;
  label: string;
};

let criteria: FilterCriteria = { status: null, author: null };
let source: { pullRequests: readonly PullRequest[]; closedList: ClosedList } = {
  pullRequests: [],
  closedList: "fetched",
};

export function filterCriteria(): FilterCriteria {
  return { status: criteria.status, author: criteria.author };
}

export function setFilterCriteria(next: FilterCriteria): void {
  criteria = { status: next.status, author: next.author };
}

export function resetFilterCriteria(): void {
  criteria = { status: null, author: null };
}

/** Last rows given to the draw entry. Changing a filter reuses them. */
export function sourcePullRequests(): readonly PullRequest[] {
  return source.pullRequests;
}

/** Whether the closed list behind the source rows was fetched. */
export function sourceClosedList(): ClosedList {
  return source.closedList;
}

export function setSourcePullRequests(
  pullRequests: readonly PullRequest[],
  closedList: ClosedList = "fetched",
): void {
  source = { pullRequests, closedList };
}

export function filterPullRequests(
  pullRequests: readonly PullRequest[],
  next: { readonly status: string | null; readonly author: string | null },
  statusOf: (pullRequest: PullRequest) => string,
): PullRequest[] {
  return pullRequests.filter((pullRequest) => {
    if (next.status !== null && statusOf(pullRequest) !== next.status) return false;
    if (next.author !== null && pullRequest.author !== next.author) return false;
    return true;
  });
}

/** Unique author logins from these rows, in code-point order. */
export function authorOptions(pullRequests: readonly PullRequest[]): string[] {
  return [...new Set(pullRequests.map((pullRequest) => pullRequest.author))].sort(byText);
}

export function statusFilterOptions<Status extends string>(
  statusKeys: readonly Status[],
  labelOf: (key: Status) => string = (key) => key,
): FilterOption[] {
  return [allOption(), ...statusKeys.map((key) => ({ value: key, label: labelOf(key) }))];
}

/** Author menu for the loaded rows. Keeps `selectedAuthor` even if that login is absent. */
export function authorFilterOptions(
  pullRequests: readonly PullRequest[],
  selectedAuthor: string | null,
): FilterOption[] {
  const authors = authorOptions(pullRequests);
  if (selectedAuthor !== null && !authors.includes(selectedAuthor)) {
    authors.push(selectedAuthor);
    authors.sort(byText);
  }
  return [
    allOption(),
    ...authors.map((author) => ({
      value: authorOptionValue(author),
      label: authorLabel(author),
    })),
  ];
}

export function authorOptionValue(author: string): string {
  return `${AUTHOR_PREFIX}${author}`;
}

export function criteriaFromControls(statusValue: string, authorValue: string): FilterCriteria {
  return {
    status: isReviewStatus(statusValue) ? statusValue : null,
    author: authorFromControl(authorValue),
  };
}

function authorFromControl(value: string): string | null {
  if (value === ALL_VALUE) return null;
  if (value.startsWith(AUTHOR_PREFIX)) return value.slice(AUTHOR_PREFIX.length);
  return value;
}

function allOption(): FilterOption {
  return { value: ALL_VALUE, label: "すべて" };
}

function byText(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}
