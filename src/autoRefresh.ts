import { GitHubRequestError } from "./github.ts";

/** Shortest automatic reload. A larger open list waits longer than this. */
export const REFRESH_INTERVAL_MS = 30 * 60 * 1000;

/**
 * Requests per hour reserved for automatic reloads.
 * The unauthenticated cap is 60; the other 10 are left for a manual refresh.
 * The first display and manual refreshes are not subtracted here.
 */
export const AUTOMATIC_REQUEST_BUDGET = 50;

const OPEN_PAGE_SIZE = 100;
const CLOSED_PULL_PAGES = 2;
const HOUR_MS = 60 * 60 * 1000;

/**
 * Requests one display may spend.
 * Open-list pages are 100 pull requests each and at least one.
 * Closed pull requests are counted as two pages, the maximum used for that list.
 * Each open pull request may also cost one reviews request.
 */
export function estimateRequestsPerLoad(openCount: number): number {
  const openPages = Math.max(1, Math.ceil(openCount / OPEN_PAGE_SIZE));
  return openPages + CLOSED_PULL_PAGES + openCount;
}

/** max(30 minutes, estimate / 50 × 1 hour). Recomputed after each successful load. */
export function refreshIntervalMs(openCount: number): number {
  const estimated = estimateRequestsPerLoad(openCount);
  return Math.max(REFRESH_INTERVAL_MS, (estimated * HOUR_MS) / AUTOMATIC_REQUEST_BUDGET);
}

/**
 * The unauthenticated primary limit window is one hour. After a rate-limit
 * response, wait that long before the next automatic attempt.
 */
export const RATE_LIMIT_WAIT_MS = 60 * 60 * 1000;

export type RefreshOutcome = "ok" | "error" | "rate_limit";

/** A successful load can carry the open-pull-request count or an explicit next delay. */
export type RefreshLoadResult =
  | RefreshOutcome
  | { outcome: RefreshOutcome; openCount?: number; delayMs?: number };

/**
 * Next automatic reload.
 * Unfetched rows wait until the rate-limit reset when that is later than 30 minutes.
 * A complete load waits max(30 minutes, calls made / 50 × 1 hour).
 */
export function refreshDelayMs(input: {
  requestCount: number;
  hasUnfetched: boolean;
  resetAtMs: number | null;
  nowMs: number;
}): number {
  if (input.hasUnfetched) {
    const untilReset = input.resetAtMs === null ? 0 : Math.max(0, input.resetAtMs - input.nowMs);
    return Math.max(REFRESH_INTERVAL_MS, untilReset);
  }
  return Math.max(
    REFRESH_INTERVAL_MS,
    (input.requestCount * HOUR_MS) / AUTOMATIC_REQUEST_BUDGET,
  );
}

export type RefreshDecision<T> = {
  items: readonly T[];
  replaceList: boolean;
  updateTimestamp: boolean;
  outcome: RefreshOutcome;
};

type Snapshot<T> = {
  repository: string;
  items: readonly T[];
};

export function outcomeFromError(error: unknown): Exclude<RefreshOutcome, "ok"> {
  if (error instanceof GitHubRequestError && error.kind === "rate_limit") return "rate_limit";
  return "error";
}

/**
 * A failed refresh of the same repository keeps the rows already on screen.
 * A different repository, or a first load, has nothing to keep.
 */
export function decideRefresh<T>(options: {
  previous: Snapshot<T> | null;
  repository: string;
  result: { ok: true; items: readonly T[] } | { ok: false; error: unknown };
}): RefreshDecision<T> {
  if (options.result.ok) {
    return {
      items: options.result.items,
      replaceList: true,
      updateTimestamp: true,
      outcome: "ok",
    };
  }

  const outcome = outcomeFromError(options.result.error);
  const previous = options.previous;
  if (previous && previous.repository === options.repository) {
    return {
      items: previous.items,
      replaceList: false,
      updateTimestamp: false,
      outcome,
    };
  }

  return {
    items: [],
    replaceList: true,
    updateTimestamp: false,
    outcome,
  };
}

/** Browser local time as `YYYY-MM-DD HH:mm:ss`. */
export function formatLocalTimestamp(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return [
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`,
    `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`,
  ].join(" ");
}

export type AutoRefresh = {
  /** Arm automatic reloads. Does not fetch by itself. */
  start(): void;
  /** Cancel the pending reload. An in-flight fetch will not schedule another. */
  stop(): void;
  /** Fetch now. A second call while one is running joins the first. */
  refreshNow(): Promise<void>;
};

type CreateAutoRefreshOptions = {
  load: () => Promise<RefreshLoadResult>;
  /** Used until a successful load reports an open count. */
  intervalMs?: number;
  rateLimitWaitMs?: number;
  isHidden?: () => boolean;
  onVisibilityChange?: (listener: () => void) => () => void;
};

function readLoadResult(result: RefreshLoadResult): {
  outcome: RefreshOutcome;
  openCount?: number;
  delayMs?: number;
} {
  if (typeof result === "string") return { outcome: result };
  return result;
}

export function createAutoRefresh(options: CreateAutoRefreshOptions): AutoRefresh {
  let intervalMs = options.intervalMs ?? REFRESH_INTERVAL_MS;
  const rateLimitWaitMs = options.rateLimitWaitMs ?? RATE_LIMIT_WAIT_MS;
  const isHidden = options.isHidden ?? (() => false);

  let stopped = true;
  let epoch = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let nextDueAt = 0;
  let inflight: Promise<void> | undefined;
  let unsubscribe = () => {};

  function clearTimer(): void {
    if (timer === undefined) return;
    clearTimeout(timer);
    timer = undefined;
  }

  function schedule(delayMs: number): void {
    clearTimer();
    nextDueAt = Date.now() + delayMs;
    if (stopped || isHidden()) return;
    const scheduledEpoch = epoch;
    timer = setTimeout(() => {
      timer = undefined;
      if (stopped || scheduledEpoch !== epoch || isHidden()) return;
      void refreshNow();
    }, delayMs);
  }

  function handleVisibility(): void {
    if (stopped) return;
    if (isHidden()) {
      clearTimer();
      return;
    }
    if (inflight || nextDueAt === 0) return;
    const remaining = nextDueAt - Date.now();
    if (remaining <= 0) {
      void refreshNow();
      return;
    }
    schedule(remaining);
  }

  function refreshNow(): Promise<void> {
    if (stopped) return Promise.resolve();
    if (inflight) return inflight;

    const runEpoch = epoch;
    clearTimer();
    let resolveDone!: () => void;
    const done = new Promise<void>((resolve) => {
      resolveDone = resolve;
    });
    inflight = done;

    void (async () => {
      let outcome: RefreshOutcome = "error";
      let openCount: number | undefined;
      let delayMs: number | undefined;
      try {
        const result = readLoadResult(await options.load());
        outcome = result.outcome;
        openCount = result.openCount;
        delayMs = result.delayMs;
      } catch {
        outcome = "error";
      }
      if (inflight === done) inflight = undefined;
      if (!stopped && runEpoch === epoch) {
        if (outcome === "ok" && delayMs !== undefined) intervalMs = delayMs;
        else if (outcome === "ok" && openCount !== undefined) intervalMs = refreshIntervalMs(openCount);
        schedule(outcome === "rate_limit" ? rateLimitWaitMs : intervalMs);
      }
      resolveDone();
    })();

    return done;
  }

  return {
    start() {
      if (!stopped) return;
      stopped = false;
      unsubscribe();
      unsubscribe = options.onVisibilityChange?.(handleVisibility) ?? (() => {});
    },
    stop() {
      stopped = true;
      epoch += 1;
      clearTimer();
      nextDueAt = 0;
      inflight = undefined;
      unsubscribe();
      unsubscribe = () => {};
    },
    refreshNow,
  };
}
