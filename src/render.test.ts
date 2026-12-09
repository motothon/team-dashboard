// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  resetFilterCriteria,
  setFilterCriteria,
  setSourcePullRequests,
  sourcePullRequests,
} from "./filter.ts";
import { renderPullRequestList } from "./render.ts";
import type { ReviewStatus } from "./reviewStatus.ts";
import type { PullRequest } from "./types.ts";

beforeEach(() => {
  document.body.innerHTML = `
    <select id="filter-status"></select>
    <select id="filter-author"></select>
    <div id="pr-list"></div>
  `;
});

afterEach(() => {
  resetFilterCriteria();
  setSourcePullRequests([]);
  document.body.replaceChildren();
});

function row(
  number: number,
  author: string,
  status: ReviewStatus | null,
): PullRequest & { reviews: []; status: ReviewStatus | null } {
  const merged = status === "merged";
  return {
    number,
    title: `Pull ${number}`,
    url: `https://github.com/expressjs/express/pull/${number}`,
    author,
    draft: false,
    state: merged ? "closed" : "open",
    merged,
    createdAt: "2026-12-01T00:00:00Z",
    updatedAt: "2026-12-02T00:00:00Z",
    reviews: [],
    status,
  };
}

const rows = [
  row(1, "ada", "approved"),
  row(2, "bea", null),
  row(3, "ada", null),
  row(4, "cara", "merged"),
];

function draw(pullRequests: readonly PullRequest[]): void {
  renderPullRequestList(pullRequests, list());
}

describe("renderPullRequestList with unfetched statuses", () => {
  it("labels rows without a loaded status 状態未取得, uncolored, and counts them apart", () => {
    draw(rows);

    expect(rowLabels()).toEqual(["合格", "状態未取得", "状態未取得", "マージ済み"]);
    const unfetched = document.querySelector<HTMLElement>('.pr-row[data-number="2"]');
    expect(unfetched?.dataset.status).toBe("unfetched");
    expect(unfetched?.querySelector<HTMLElement>(".pr-status-label")?.dataset.status).toBe(
      "unfetched",
    );
    expect(summaryTotal()).toBe("合計 4件");
    expect(summaryStatuses()).toEqual([
      ["レビュー待ち", "0件"],
      ["要修正", "0件"],
      ["合格", "1件"],
      ["マージ済み", "1件"],
      ["状態未取得", "2件"],
    ]);
  });

  it("leaves 状態未取得 out of the summary when every status is known", () => {
    draw([row(1, "ada", "approved"), row(4, "cara", "merged")]);

    expect(summaryStatuses().map(([label]) => label)).toEqual([
      "レビュー待ち",
      "要修正",
      "合格",
      "マージ済み",
    ]);
  });

  it("offers only the four statuses, hides unfetched rows under one, and keeps them under すべて and an author", () => {
    draw(rows);
    const status = document.querySelector<HTMLSelectElement>("#filter-status")!;
    expect([...status.options].map((option) => option.text)).toEqual([
      "すべて",
      "レビュー待ち",
      "要修正",
      "合格",
      "マージ済み",
    ]);

    setFilterCriteria({ status: "approved", author: null });
    draw(rows);
    expect(rowLabels()).toEqual(["合格"]);
    expect(summaryStatuses().at(-1)).toEqual(["状態未取得", "2件"]);

    setFilterCriteria({ status: "awaiting_review", author: null });
    draw(rows);
    expect(rowLabels()).toEqual([]);

    setFilterCriteria({ status: null, author: "ada" });
    draw(rows);
    expect(rowLabels()).toEqual(["合格", "状態未取得"]);

    setFilterCriteria({ status: null, author: null });
    draw(rows);
    expect(rowLabels()).toEqual(["合格", "状態未取得", "状態未取得", "マージ済み"]);
  });
});

describe("renderPullRequestList when the closed list was not fetched", () => {
  it("counts マージ済み as 未取得 through a filter redraw, and as 件 again for the next list", () => {
    const open = [row(1, "ada", null), row(2, "bea", null)];
    renderPullRequestList(open, list(), "unfetched");
    expect(summaryStatuses()).toEqual([
      ["レビュー待ち", "未取得"],
      ["要修正", "未取得"],
      ["合格", "未取得"],
      ["マージ済み", "未取得"],
      ["状態未取得", "2件"],
    ]);
    expect(summaryTotal()).toBe("合計 2件");

    setFilterCriteria({ status: "merged", author: null });
    draw(sourcePullRequests());
    expect(document.querySelector(".pr-filter-empty")?.textContent).toBe("マージ済みは未取得です。");
    expect(summaryStatuses()).toContainEqual(["レビュー待ち", "未取得"]);

    setFilterCriteria({ status: null, author: "ada" });
    draw(sourcePullRequests());
    expect(rowLabels()).toEqual(["状態未取得"]);
    expect(summaryStatuses()).toContainEqual(["マージ済み", "未取得"]);

    draw([...open]);
    expect(summaryStatuses()).toContainEqual(["マージ済み", "0件"]);
  });
});

function list(): HTMLElement {
  return document.querySelector<HTMLElement>("#pr-list")!;
}

function rowLabels(): string[] {
  return [...document.querySelectorAll(".pr-status-label")].map((node) => node.textContent ?? "");
}

function summaryTotal(): string {
  return document.querySelector(".pr-summary-total")?.textContent ?? "";
}

function summaryStatuses(): [string, string][] {
  const group = document.querySelector(".pr-summary-group");
  if (!group) return [];
  return [...group.querySelectorAll("li")].map((item) => [
    item.querySelector(".pr-summary-label")?.textContent ?? "",
    item.querySelector(".pr-summary-count")?.textContent ?? "",
  ]);
}
