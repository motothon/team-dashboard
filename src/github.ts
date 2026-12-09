import type { PullRequestReview } from "./reviewStatus.ts";
import type { PullRequest } from "./types.ts";

export type GitHubErrorKind =
  | "invalid_repository"
  | "not_found"
  | "rate_limit"
  | "unavailable";

export class GitHubRequestError extends Error {
  readonly kind: GitHubErrorKind;
  readonly status?: number;
  readonly rateLimit: RateLimit | null;

  constructor(kind: GitHubErrorKind, status?: number, rateLimit: RateLimit | null = null) {
    super(kind);
    this.name = "GitHubRequestError";
    this.kind = kind;
    this.status = status;
    this.rateLimit = rateLimit;
  }
}

const MESSAGES: Record<GitHubErrorKind, string> = {
  invalid_repository: "リポジトリ名は owner/repo の形式で入力してください。",
  not_found: "リポジトリが見つかりません。owner/repo を確認してください。",
  rate_limit:
    "GitHub API のレート制限に達しました。しばらく時間をおいてから再度お試しください。",
  unavailable:
    "プルリクエストを取得できませんでした。しばらく時間をおいてから再度お試しください。",
};

export const EMPTY_PULL_REQUESTS_MESSAGE = "開いているプルリクエストはありません。";

/** A review request hit the limit. The list is shown, with the rest 状態未取得. */
export const REVIEW_RATE_LIMIT_MESSAGE =
  "GitHub API の呼び出し上限に達しました。取得できた状態だけを表示し、残りは状態未取得です。";

export function githubErrorMessage(error: unknown): string {
  if (error instanceof GitHubRequestError) return MESSAGES[error.kind];
  return MESSAGES.unavailable;
}

const NAME = /^[A-Za-z0-9_.-]+$/;
/** 100 pull requests per page. Stop after 1,000 so one search cannot walk the API without bound. */
const MAX_PAGES = 10;

function parseRepository(input: string): { owner: string; repo: string } {
  const parts = input.trim().split("/");
  if (parts.length !== 2 || !NAME.test(parts[0] ?? "") || !NAME.test(parts[1] ?? "")) {
    throw new GitHubRequestError("invalid_repository");
  }
  return { owner: parts[0], repo: parts[1] };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function toPullRequest(value: unknown): PullRequest {
  if (!isRecord(value)) throw new GitHubRequestError("unavailable");

  const user = value.user;
  const author = isRecord(user) && typeof user.login === "string" ? user.login : "";
  const state = value.state === "open" || value.state === "closed" ? value.state : null;
  if (
    typeof value.number !== "number" ||
    typeof value.title !== "string" ||
    typeof value.html_url !== "string" ||
    state === null ||
    typeof value.created_at !== "string" ||
    typeof value.updated_at !== "string"
  ) {
    throw new GitHubRequestError("unavailable");
  }

  const merged =
    typeof value.merged === "boolean" ? value.merged : typeof value.merged_at === "string";

  return {
    number: value.number,
    title: value.title,
    url: value.html_url,
    author,
    draft: value.draft === true,
    state,
    merged,
    createdAt: value.created_at,
    updatedAt: value.updated_at,
  };
}

function nextPageUrl(link: string | null): string | null {
  if (!link) return null;
  const match = /<([^>]+)>;\s*rel="next"/.exec(link);
  return match?.[1] ?? null;
}

export type RateLimit = { limit: number; remaining: number; resetAtMs: number };

/**
 * One load's requests. Every request adds to `requestCount` and keeps the latest
 * rate-limit headers, even on an error. When the latest headers have remaining 0,
 * `fetchPage` throws `rate_limit` and does not send that request, so `requestCount`
 * stays the same. `fetchPullRequestReviews` starts no page once `requestCount`
 * reaches `maxRequests`, and a 403 or 429 sets that to 0.
 */
export type RateLimitLog = {
  requestCount: number;
  rateLimit: RateLimit | null;
  maxRequests: number;
};

function readRateLimit(headers: Headers): RateLimit | null {
  const limit = headerCount(headers, "x-ratelimit-limit");
  const remaining = headerCount(headers, "x-ratelimit-remaining");
  const resetSeconds = headerCount(headers, "x-ratelimit-reset");
  if (limit === null || remaining === null || resetSeconds === null) return null;
  return { limit, remaining, resetAtMs: resetSeconds * 1000 };
}

function headerCount(headers: Headers, name: string): number | null {
  const value = headers.get(name)?.trim();
  return value && /^\d+$/.test(value) ? Number(value) : null;
}

function rateLimitReached(log: RateLimitLog | undefined): boolean {
  return log?.rateLimit !== null && log?.rateLimit !== undefined && log.rateLimit.remaining === 0;
}

async function fetchPage(
  url: string,
  log?: RateLimitLog,
): Promise<{ items: unknown[]; next: string | null }> {
  if (rateLimitReached(log)) {
    throw new GitHubRequestError("rate_limit", 403, log?.rateLimit ?? null);
  }
  if (log) log.requestCount += 1;
  let response: Response;
  try {
    response = await fetch(url, {
      headers: {
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
      },
    });
  } catch {
    throw new GitHubRequestError("unavailable");
  }

  if (log) log.rateLimit = readRateLimit(response.headers) ?? log.rateLimit;
  if (response.status === 404) throw new GitHubRequestError("not_found", 404);
  if (response.status === 403 || response.status === 429) {
    if (log) log.maxRequests = 0;
    throw new GitHubRequestError("rate_limit", response.status, log?.rateLimit ?? null);
  }
  if (!response.ok) throw new GitHubRequestError("unavailable", response.status);

  let body: unknown;
  try {
    body = await response.json();
  } catch {
    throw new GitHubRequestError("unavailable", response.status);
  }
  if (!Array.isArray(body)) throw new GitHubRequestError("unavailable", response.status);

  return { items: body, next: nextPageUrl(response.headers.get("Link")) };
}

/** Load open pull requests for `owner/repo`. Rendering stays outside this function. */
export async function fetchOpenPullRequests(
  repository: string,
  log?: RateLimitLog,
): Promise<PullRequest[]> {
  const { owner, repo } = parseRepository(repository);
  const pulls: PullRequest[] = [];
  const seen = new Set<string>();
  let url: string | null =
    `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/pulls?state=open&per_page=100`;

  for (let page = 0; url && page < MAX_PAGES; page += 1) {
    if (seen.has(url)) break;
    seen.add(url);
    const result = await fetchPage(url, log);
    for (const item of result.items) pulls.push(toPullRequest(item));
    url = result.next;
  }

  return pulls;
}

/** Recently updated merged pull requests. One closed page, plus a second only when the first has fewer than 10. */
const RECENT_MERGED_LIMIT = 10;
const MERGED_MAX_PAGES = 2;
/** Reviews are oldest-first. Follow a few pages so a later approval is not stuck on page 2. */
const REVIEW_MAX_PAGES = 3;

export async function fetchRecentMergedPullRequests(
  repository: string,
  log?: RateLimitLog,
): Promise<PullRequest[]> {
  const { owner, repo } = parseRepository(repository);
  const merged: PullRequest[] = [];
  const seen = new Set<string>();
  let url: string | null =
    `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/pulls?state=closed&sort=updated&direction=desc&per_page=100`;

  for (let page = 0; url && page < MERGED_MAX_PAGES && merged.length < RECENT_MERGED_LIMIT; page += 1) {
    if (seen.has(url)) break;
    seen.add(url);
    const result = await fetchPage(url, log);
    for (const item of result.items) {
      const pullRequest = toPullRequest(item);
      if (!pullRequest.merged) continue;
      merged.push(pullRequest);
      if (merged.length >= RECENT_MERGED_LIMIT) break;
    }
    url = result.next;
  }

  return merged;
}

/**
 * Reviews for one open pull request. Merged rows do not need this call.
 * Null when `log` allows no more requests before the last page: a partial list is not returned.
 */
export async function fetchPullRequestReviews(
  repository: string,
  pullNumber: number,
  log?: RateLimitLog,
): Promise<PullRequestReview[] | null> {
  const { owner, repo } = parseRepository(repository);
  const reviews: PullRequestReview[] = [];
  const seen = new Set<string>();
  let url: string | null =
    `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/pulls/${encodeURIComponent(String(pullNumber))}/reviews?per_page=100`;

  for (let page = 0; url && page < REVIEW_MAX_PAGES; page += 1) {
    if (seen.has(url)) break;
    if (log && log.requestCount >= log.maxRequests) return null;
    seen.add(url);
    const result = await fetchPage(url, log);
    for (const item of result.items) {
      const review = toPullRequestReview(item);
      if (review) reviews.push(review);
    }
    url = result.next;
  }

  return reviews;
}

function toPullRequestReview(value: unknown): PullRequestReview | null {
  if (!isRecord(value) || typeof value.id !== "number" || typeof value.state !== "string") return null;
  const user = value.user;
  const reviewer = isRecord(user) && typeof user.login === "string" ? user.login : "";
  if (!reviewer) return null;
  return {
    id: value.id,
    reviewer,
    state: value.state,
    submittedAt: typeof value.submitted_at === "string" ? value.submitted_at : "",
  };
}
