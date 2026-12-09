import { isReviewStatus, type ReviewStatus } from "./reviewStatus.ts";

/** Review status of one open pull request, valid while its list `updatedAt` is unchanged. */
export type CachedReviewStatus = { updatedAt: string; status: ReviewStatus };

const KEY_PREFIX = "team-dashboard:review-status:";

function storageKey(repository: string): string {
  return KEY_PREFIX + repository.trim().toLowerCase();
}

/** Empty when localStorage is missing, throws, or holds nothing usable. */
export function readReviewStatusCache(repository: string): Map<number, CachedReviewStatus> {
  let text: string | null;
  try {
    text = globalThis.localStorage.getItem(storageKey(repository));
  } catch {
    return new Map();
  }
  return parseCache(text);
}

/** Replaces the repository's entries with these. */
export function writeReviewStatusCache(
  repository: string,
  entries: ReadonlyMap<number, CachedReviewStatus>,
): void {
  try {
    globalThis.localStorage.setItem(
      storageKey(repository),
      JSON.stringify(Object.fromEntries(entries)),
    );
  } catch {
    // Without storage the next load fetches these reviews again.
  }
}

function parseCache(text: string | null): Map<number, CachedReviewStatus> {
  const entries = new Map<number, CachedReviewStatus>();
  if (text === null) return entries;

  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return entries;
  }
  if (!isRecord(value)) return entries;

  for (const [key, entry] of Object.entries(value)) {
    const pullNumber = Number(key);
    if (!Number.isSafeInteger(pullNumber) || pullNumber <= 0 || !isRecord(entry)) continue;
    if (typeof entry.updatedAt !== "string" || !isReviewStatus(entry.status)) continue;
    entries.set(pullNumber, { updatedAt: entry.updatedAt, status: entry.status });
  }
  return entries;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}
