import {
  criteriaFromControls,
  resetFilterCriteria,
  setFilterCriteria,
  setSourcePullRequests,
  sourcePullRequests,
} from "./filter.ts";
import { EMPTY_PULL_REQUESTS_MESSAGE, GitHubRequestError, githubErrorMessage } from "./github.ts";
import { loadDashboardPullRequests } from "./loadDashboard.ts";
import { renderPullRequestList } from "./render.ts";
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

form.addEventListener("submit", (event) => {
  event.preventDefault();
  void showRepository(input.value);
});

statusSelect.addEventListener("change", onFilterChange);
authorSelect.addEventListener("change", onFilterChange);

function onFilterChange(): void {
  setFilterCriteria(criteriaFromControls(statusSelect.value, authorSelect.value));
  showLoaded(sourcePullRequests());
}

async function showRepository(repository: string): Promise<void> {
  submit.disabled = true;
  resetFilterCriteria();
  filters.hidden = true;
  // A zero summary is only for a fetch that succeeded with no rows.
  clearList();
  setMessage("読み込み中…", "loading");
  try {
    const pullRequests = await loadDashboardPullRequests(repository);
    showLoaded(pullRequests);
    filters.hidden = false;
  } catch (error) {
    filters.hidden = true;
    clearList();
    const kind = error instanceof GitHubRequestError ? error.kind : "unavailable";
    setMessage(githubErrorMessage(error), kind);
  } finally {
    submit.disabled = false;
  }
}

function showLoaded(pullRequests: readonly PullRequest[]): void {
  renderPullRequestList(pullRequests, list);
  if (pullRequests.length === 0) setMessage(EMPTY_PULL_REQUESTS_MESSAGE, "empty");
  else setMessage("", "");
}

/** Drop the list without painting a zero summary. */
function clearList(): void {
  setSourcePullRequests([]);
  list.replaceChildren();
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
