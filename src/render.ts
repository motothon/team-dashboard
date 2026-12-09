import { reviewStatusLabel, reviewStatusOf, type ReviewStatus } from "./reviewStatus.ts";
import { summarizePullRequests } from "./summary.ts";
import type { PullRequest } from "./types.ts";

/** Shown even at zero, in the same order as the list legend. */
const SUMMARY_STATUSES: readonly ReviewStatus[] = [
  "awaiting_review",
  "changes_requested",
  "approved",
  "merged",
];

/**
 * The only draw entry point. Pass the full fetched list: the summary counts
 * every row (before any filter) and the table is redrawn with it. Replacing
 * the container contents leaves the rest of the page (filters, clock) alone.
 */
export function renderPullRequestList(
  pullRequests: readonly PullRequest[],
  container: HTMLElement,
): void {
  container.replaceChildren(renderSummary(pullRequests));
  if (pullRequests.length === 0) return;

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
  for (const pullRequest of pullRequests) tbody.append(renderRow(pullRequest));

  table.append(thead, tbody);
  container.append(table);
}

function renderSummary(pullRequests: readonly PullRequest[]): HTMLElement {
  const summary = summarizePullRequests(pullRequests, reviewStatusOf, SUMMARY_STATUSES);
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
        label: reviewStatusLabel(item.status),
        count: item.count,
      })),
    ),
    renderSummaryGroup(
      "作成者",
      summary.byAuthor.map((item) => ({
        label: item.author || "（不明）",
        count: item.count,
      })),
    ),
  );
  return section;
}

function renderSummaryGroup(
  heading: string,
  items: readonly { label: string; count: number }[],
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
    count.textContent = `${item.count}件`;
    row.append(label, count);
    list.append(row);
  }
  group.append(list);
  return group;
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
