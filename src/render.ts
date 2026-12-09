import { listStatus } from "./status.ts";
import type { PullRequest } from "./types.ts";

/**
 * The only draw entry point. Callers filter or reload, then pass the rows here.
 * Replacing the container contents leaves the rest of the page (filters, clock) alone.
 */
export function renderPullRequestList(
  pullRequests: readonly PullRequest[],
  container: HTMLElement,
): void {
  container.replaceChildren();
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

function renderRow(pullRequest: PullRequest): HTMLTableRowElement {
  const row = document.createElement("tr");
  row.className = "pr-row";
  row.dataset.number = String(pullRequest.number);
  row.dataset.status = listStatus(pullRequest);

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

  const statusCell = document.createElement("td");
  statusCell.className = "pr-status";
  statusCell.textContent = listStatus(pullRequest);

  row.append(titleCell, authorCell, statusCell);
  return row;
}
