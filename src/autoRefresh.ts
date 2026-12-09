import { GitHubRequestError } from "./github.ts";

/**
 * Twice an hour.
 *
 * Unauthenticated GitHub REST allows 60 requests per hour. Issue #2 can add
 * one request for recently merged pull requests and one reviews request per
 * open pull request. About 15 open pull requests is then
 * 1 + 1 + 15 = 17 requests per refresh, and 2 refreshes use about 34.
 * The other ~26 cover one manual refresh (another ~17) plus a second page
 * or a failed retry. Every 15 minutes would be ~68 requests and does not fit.
 */
export const REFRESH_INTERVAL_MS = 30 * 60 * 1000;

/**
 * The unauthenticated primary limit window is one hour. After a rate-limit
 * response, wait that long before the next automatic attempt.
 */
export const RATE_LIMIT_WAIT_MS = 60 * 60 * 1000;

export type RefreshOutcome = "ok" | "error" | "rate_limit";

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
  load: () => Promise<RefreshOutcome>;
  intervalMs?: number;
  rateLimitWaitMs?: number;
  isHidden?: () => boolean;
  onVisibilityChange?: (listener: () => void) => () => void;
};

export function createAutoRefresh(options: CreateAutoRefreshOptions): AutoRefresh {
  const intervalMs = options.intervalMs ?? REFRESH_INTERVAL_MS;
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
      try {
        outcome = await options.load();
      } catch {
        outcome = "error";
      }
      if (inflight === done) inflight = undefined;
      if (!stopped && runEpoch === epoch) {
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
