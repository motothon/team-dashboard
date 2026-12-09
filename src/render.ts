import {
  ALL_VALUE,
  authorFilterOptions,
  authorLabel,
  authorOptionValue,
  filterCriteria,
  filterPullRequests,
  setSourcePullRequests,
  sourceClosedList,
  sourcePullRequests,
  statusFilterOptions,
  type FilterOption,
} from "./filter.ts";
import type { ClosedList } from "./loadDashboard.ts";
import {
  listedStatusLabel,
  listedStatusOf,
  REVIEW_STATUSES,
  reviewStatusLabel,
} from "./reviewStatus.ts";
import { summarizePullRequests } from "./summary.ts";
import type { PullRequest } from "./types.ts";

/**
 * The only draw entry point. Pass the full fetched list: the summary counts
 * every row, and the held filter is applied to the table only, so a later
 * refresh can call this again without dropping the current criteria.
 * Replacing the container leaves the filter controls, which sit outside it, in place.
 * `closedList` is stored with new rows only, so a filter redraw keeps the stored one.
 */
export function renderPullRequestList(
  pullRequests: readonly PullRequest[],
  container: HTMLElement,
  closedList: ClosedList = "fetched",
): void {
  if (pullRequests !== sourcePullRequests()) {
    setSourcePullRequests(pullRequests, closedList);
    syncFilterControls(pullRequests);
  }

  const visible = filterPullRequests(pullRequests, filterCriteria(), listedStatusOf);
  container.replaceChildren(renderSummary(pullRequests, sourceClosedList()));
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

function renderSummary(pullRequests: readonly PullRequest[], closedList: ClosedList): HTMLElement {
  const summary = summarizePullRequests(pullRequests, listedStatusOf, REVIEW_STATUSES);
  const countsUnfetched =
    closedList === "unfetched" &&
    pullRequests.length > 0 &&
    pullRequests.every((pullRequest) => listedStatusOf(pullRequest) === "unfetched");
  const section = document.createElement("section");
  section.className = "pr-summary";

  const heading = document.createElement("h2");
  heading.className = "pr-summary-heading";
  heading.textContent = "集計";

  const total = document.createElement("p");
  total.className = "pr-summary-total";
  total.textContent = `合計 ${summary.total}件`;

  section.append(
    heading,
    total,
    renderSummaryGroup(
      "状態",
      summary.byStatus.map((item) => ({
        label: listedStatusLabel(item.status),
        count:
          closedList === "unfetched" &&
          item.status !== "unfetched" &&
          (item.status === "merged" || countsUnfetched)
            ? null
            : item.count,
      })),
    ),
    renderSummaryGroup(
      "作成者",
      summary.byAuthor.map((item) => ({
        label: authorLabel(item.author),
        count: item.count,
      })),
    ),
  );
  return section;
}

/** A null count was not fetched and shows 未取得. */
function renderSummaryGroup(
  heading: string,
  items: readonly { label: string; count: number | null }[],
): HTMLElement {
  const group = document.createElement("div");
  group.className = "pr-summary-group";

  const title = document.createElement("h3");
  title.textContent = heading;
  group.append(title);

  if (items.length === 0) {
    const empty = document.createElement("p");
    empty.className = "pr-summary-empty";
    empty.textContent = "0件";
    group.append(empty);
    return group;
  }

  const list = document.createElement("ul");
  list.className = "pr-summary-counts";
  for (const item of items) {
    const row = document.createElement("li");
    const label = document.createElement("span");
    label.className = "pr-summary-label";
    label.textContent = item.label;
    const count = document.createElement("span");
    count.className = "pr-summary-count";
    count.textContent = item.count === null ? "未取得" : `${item.count}件`;
    row.append(label, count);
    list.append(row);
  }
  group.append(list);
  return group;
}

function renderRow(pullRequest: PullRequest): HTMLTableRowElement {
  const status = listedStatusOf(pullRequest);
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
  authorCell.textContent = authorLabel(pullRequest.author);

  const label = document.createElement("span");
  label.className = "pr-status-label";
  label.dataset.status = status;
  label.textContent = listedStatusLabel(status);

  const statusCell = document.createElement("td");
  statusCell.className = "pr-status";
  statusCell.append(label);

  row.append(titleCell, authorCell, statusCell);
  return row;
}

const NO_MATCH_MESSAGE = "該当するプルリクエストはありません。";
const MERGED_UNFETCHED_MESSAGE = "マージ済みは未取得です。";

function noMatch(): HTMLParagraphElement {
  const paragraph = document.createElement("p");
  paragraph.className = "pr-filter-empty";
  const mergedUnfetched =
    sourceClosedList() === "unfetched" && filterCriteria().status === "merged";
  paragraph.textContent = mergedUnfetched ? MERGED_UNFETCHED_MESSAGE : NO_MATCH_MESSAGE;
  return paragraph;
}

function syncFilterControls(pullRequests: readonly PullRequest[]): void {
  const criteria = filterCriteria();
  const status = control("filter-status");
  const author = control("filter-author");
  if (status) {
    fillSelect(
      status,
      statusFilterOptions(REVIEW_STATUSES, reviewStatusLabel),
      criteria.status ?? ALL_VALUE,
    );
  }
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
