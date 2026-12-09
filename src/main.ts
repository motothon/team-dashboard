import {
  createAutoRefresh,
  decideRefresh,
  formatLocalTimestamp,
  refreshDelayMs,
  type RefreshLoadResult,
} from "./autoRefresh.ts";
import {
  criteriaFromControls,
  resetFilterCriteria,
  setFilterCriteria,
  setSourcePullRequests,
  sourcePullRequests,
} from "./filter.ts";
import {
  EMPTY_PULL_REQUESTS_MESSAGE,
  GitHubRequestError,
  githubErrorMessage,
  type RateLimit,
  REVIEW_RATE_LIMIT_MESSAGE,
} from "./github.ts";
import { type ClosedList, loadDashboardPullRequests } from "./loadDashboard.ts";
import { renderPullRequestList } from "./render.ts";
import { listedStatusOf } from "./reviewStatus.ts";
import type { PullRequest } from "./types.ts";
import "./style.css";

const form = required<HTMLFormElement>("#repo-form");
const input = required<HTMLInputElement>("#repository");
const message = required<HTMLParagraphElement>("#message");
const list = required<HTMLDivElement>("#pr-list");
const submit = required<HTMLButtonElement>("#submit");
const filters = required<HTMLDivElement>("#filters");
const statusSelect = required<HTMLSelectElement>("#filter-status");
const authorSelect = required<HTMLSelectElement>("#filter-author");
const refreshNowButton = required<HTMLButtonElement>("#refresh-now");
const updatedAt = required<HTMLParagraphElement>("#updated-at");
const rateLimitLine = required<HTMLParagraphElement>("#rate-limit");

let requested = "";
let pending = 0;
let requestSerial = 0;
let shown: { repository: string; items: readonly PullRequest[] } | null = null;

const refresh = createAutoRefresh({
  load: loadRepository,
  isHidden: () => document.visibilityState === "hidden",
  onVisibilityChange(listener) {
    document.addEventListener("visibilitychange", listener);
    return () => document.removeEventListener("visibilitychange", listener);
  },
});

form.addEventListener("submit", (event) => {
  event.preventDefault();
  void showRepository(input.value);
});

refreshNowButton.addEventListener("click", () => {
  void refresh.refreshNow();
});

statusSelect.addEventListener("change", onFilterChange);
authorSelect.addEventListener("change", onFilterChange);

function onFilterChange(): void {
  setFilterCriteria(criteriaFromControls(statusSelect.value, authorSelect.value));
  renderPullRequestList(sourcePullRequests(), list);
}

async function showRepository(repository: string): Promise<void> {
  requested = repository.trim();
  resetFilterCriteria();
  refresh.stop();
  refresh.start();
  await refresh.refreshNow();
}

async function loadRepository(): Promise<RefreshLoadResult> {
  const repository = requested;
  const serial = ++requestSerial;
  setBusy(true);
  try {
    if (shown?.repository !== repository) {
      shown = null;
      filters.hidden = true;
      clearList();
      setUpdatedAt(null);
      setRateLimit(null);
      setMessage("読み込み中…", "loading");
    }

    const hasDisplayedList = shown !== null;
    const load = await loadDashboardPullRequests(repository, { hasDisplayedList });
    if (serial !== requestSerial) return "ok";
    const pullRequests = load.pullRequests;
    const decision = decideRefresh({
      previous: shown,
      repository,
      result: { ok: true, items: pullRequests },
    });
    if (decision.replaceList) paintPullRequests(decision.items, load.closedList);
    shown = { repository, items: pullRequests };
    filters.hidden = false;
    if (decision.updateTimestamp) setUpdatedAt(new Date());
    setRateLimit(load.rateLimit);
    if (load.closedList === "unfetched") {
      setMessage(githubErrorMessage(new GitHubRequestError("rate_limit")), "rate_limit");
    } else if (load.hitRateLimit) setMessage(REVIEW_RATE_LIMIT_MESSAGE, "rate_limit");
    else if (pullRequests.length === 0) setMessage(EMPTY_PULL_REQUESTS_MESSAGE, "empty");
    else setMessage("", "");
    return {
      outcome: decision.outcome,
      delayMs: refreshDelayMs({
        requestCount: load.requestCount,
        hasUnfetched: pullRequests.some((pullRequest) => listedStatusOf(pullRequest) === "unfetched"),
        resetAtMs: load.rateLimit?.resetAtMs ?? null,
        nowMs: Date.now(),
      }),
    };
  } catch (error) {
    if (serial !== requestSerial) return "ok";
    const decision = decideRefresh({
      previous: shown,
      repository,
      result: { ok: false, error },
    });
    if (decision.replaceList) {
      clearList();
      shown = null;
      filters.hidden = true;
    }
    const kind = error instanceof GitHubRequestError ? error.kind : "unavailable";
    if (error instanceof GitHubRequestError && error.kind === "rate_limit" && error.rateLimit) {
      setRateLimit(error.rateLimit);
    }
    setMessage(githubErrorMessage(error), kind);
    return decision.outcome;
  } finally {
    setBusy(false);
  }
}

/** Redraw the loaded rows. The message stays with the last fetch. */
function paintPullRequests(items: readonly PullRequest[], closedList: ClosedList): void {
  renderPullRequestList(items, list, closedList);
}

/** Drop the list without painting a zero summary. */
function clearList(): void {
  setSourcePullRequests([]);
  list.replaceChildren();
}

function setUpdatedAt(date: Date | null): void {
  updatedAt.textContent = date ? `最終更新: ${formatLocalTimestamp(date)}` : "";
}

function setRateLimit(rate: RateLimit | null): void {
  rateLimitLine.textContent = rate
    ? `残り ${rate.remaining}/${rate.limit}（次に取れる時刻: ${formatLocalTimestamp(new Date(rate.resetAtMs))}）`
    : "";
}

function setBusy(busy: boolean): void {
  pending = busy ? pending + 1 : Math.max(0, pending - 1);
  const disabled = pending > 0;
  submit.disabled = disabled;
  refreshNowButton.disabled = disabled || requested.length === 0;
}

function setMessage(text: string, kind: string): void {
  message.textContent = text;
  if (kind) message.dataset.kind = kind;
  else delete message.dataset.kind;
}

function required<T extends Element>(selector: string): T {
  const element = document.querySelector(selector);
  if (!element) throw new Error(`Missing element: ${selector}`);
  return element as T;
}
