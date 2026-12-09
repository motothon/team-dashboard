import {
  createAutoRefresh,
  decideRefresh,
  formatLocalTimestamp,
  type RefreshLoadResult,
} from "./autoRefresh.ts";
import {
  EMPTY_PULL_REQUESTS_MESSAGE,
  fetchOpenPullRequests,
  GitHubRequestError,
  githubErrorMessage,
} from "./github.ts";
import { renderPullRequestList } from "./render.ts";
import type { PullRequest } from "./types.ts";
import "./style.css";

const form = required<HTMLFormElement>("#repo-form");
const input = required<HTMLInputElement>("#repository");
const message = required<HTMLParagraphElement>("#message");
const list = required<HTMLDivElement>("#pr-list");
const submit = required<HTMLButtonElement>("#submit");
const refreshNowButton = required<HTMLButtonElement>("#refresh-now");
const updatedAt = required<HTMLParagraphElement>("#updated-at");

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

async function showRepository(repository: string): Promise<void> {
  requested = repository.trim();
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
      paintPullRequests([]);
      setUpdatedAt(null);
      setMessage("読み込み中…", "loading");
    }

    const pullRequests = await fetchOpenPullRequests(repository);
    if (serial !== requestSerial) return "ok";
    const decision = decideRefresh({
      previous: shown,
      repository,
      result: { ok: true, items: pullRequests },
    });
    if (decision.replaceList) paintPullRequests(decision.items);
    shown = { repository, items: pullRequests };
    if (decision.updateTimestamp) setUpdatedAt(new Date());
    if (pullRequests.length === 0) setMessage(EMPTY_PULL_REQUESTS_MESSAGE, "empty");
    else setMessage("", "");
    return { outcome: decision.outcome, openCount: pullRequests.length };
  } catch (error) {
    if (serial !== requestSerial) return "ok";
    const decision = decideRefresh({
      previous: shown,
      repository,
      result: { ok: false, error },
    });
    if (decision.replaceList) {
      paintPullRequests(decision.items);
      shown = null;
    }
    const kind = error instanceof GitHubRequestError ? error.kind : "unavailable";
    setMessage(githubErrorMessage(error), kind);
    return decision.outcome;
  } finally {
    setBusy(false);
  }
}

/** The only caller of the list entry point. Nodes outside `#pr-list` stay put. */
function paintPullRequests(items: readonly PullRequest[]): void {
  renderPullRequestList(items, list);
}

function setUpdatedAt(date: Date | null): void {
  updatedAt.textContent = date ? `最終更新: ${formatLocalTimestamp(date)}` : "";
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
