import {
  ALL_VALUE,
  authorFilterOptions,
  authorOptionValue,
  filterCriteria,
  filterPullRequests,
  setSourcePullRequests,
  sourcePullRequests,
  statusFilterOptions,
  type FilterOption,
} from "./filter.ts";
import { reviewStatusLabel, reviewStatusOf } from "./reviewStatus.ts";
import { LIST_STATUSES, listStatus } from "./status.ts";
import type { PullRequest } from "./types.ts";

/**
 * The only draw entry point. Pass the loaded rows; the held filter is applied here,
 * so a later refresh can call this again without dropping the current criteria.
 * Replacing the container leaves the filter controls, which sit outside it, in place.
 */
export function renderPullRequestList(
  pullRequests: readonly PullRequest[],
  container: HTMLElement,
): void {
  if (pullRequests !== sourcePullRequests()) {
    setSourcePullRequests(pullRequests);
    syncFilterControls(pullRequests);
  }

  const visible = filterPullRequests(pullRequests, filterCriteria(), listStatus);
  container.replaceChildren();
  if (visible.length === 0) {
    if (pullRequests.length > 0) container.append(noMatch());
    return;
  }

  const table = document.createElement("table");
  table.className = "pr-list";

  const headRow = document.createElement("tr");
  for (const label of ["タイトル", "作成者", "状態"]) {
    const cell = document.createElement("th");
    cell.scope = "col";
    cell.textContent = label;
    headRow.append(cell);
  }
  const thead = document.createElement("thead");
  thead.append(headRow);

  const tbody = document.createElement("tbody");
  for (const pullRequest of visible) tbody.append(renderRow(pullRequest));

  table.append(thead, tbody);
  container.append(table);
}

function renderRow(pullRequest: PullRequest): HTMLTableRowElement {
  const status = reviewStatusOf(pullRequest);
  const row = document.createElement("tr");
  row.className = "pr-row";
  row.dataset.number = String(pullRequest.number);
  row.dataset.status = status;

  const title = document.createElement("a");
  title.className = "pr-title";
  title.href = pullRequest.url;
  title.target = "_blank";
  title.rel = "noopener noreferrer";
  title.textContent = pullRequest.title;

  const titleCell = document.createElement("td");
  titleCell.append(title);

  const authorCell = document.createElement("td");
  authorCell.className = "pr-author";
  authorCell.textContent = pullRequest.author;

  const label = document.createElement("span");
  label.className = "pr-status-label";
  label.dataset.status = status;
  label.textContent = reviewStatusLabel(status);

  const statusCell = document.createElement("td");
  statusCell.className = "pr-status";
  statusCell.append(label);

  row.append(titleCell, authorCell, statusCell);
  return row;
}

const NO_MATCH_MESSAGE = "該当するプルリクエストはありません。";

function noMatch(): HTMLParagraphElement {
  const paragraph = document.createElement("p");
  paragraph.className = "pr-filter-empty";
  paragraph.textContent = NO_MATCH_MESSAGE;
  return paragraph;
}

function syncFilterControls(pullRequests: readonly PullRequest[]): void {
  const criteria = filterCriteria();
  const status = control("filter-status");
  const author = control("filter-author");
  if (status) fillSelect(status, statusFilterOptions(LIST_STATUSES), criteria.status ?? ALL_VALUE);
  if (author) {
    const value = criteria.author === null ? ALL_VALUE : authorOptionValue(criteria.author);
    fillSelect(author, authorFilterOptions(pullRequests, criteria.author), value);
  }
}

function control(id: string): HTMLSelectElement | null {
  const element = document.getElementById(id);
  return element instanceof HTMLSelectElement ? element : null;
}

function fillSelect(select: HTMLSelectElement, options: readonly FilterOption[], value: string): void {
  select.replaceChildren(
    ...options.map((item) => {
      const option = document.createElement("option");
      option.value = item.value;
      option.textContent = item.label;
      return option;
    }),
  );
  select.value = value;
}
