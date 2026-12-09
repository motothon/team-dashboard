import { afterEach, describe, expect, it } from "vitest";
import {
  ALL_VALUE,
  authorFilterOptions,
  authorOptionValue,
  authorOptions,
  criteriaFromControls,
  filterCriteria,
  filterPullRequests,
  resetFilterCriteria,
  setFilterCriteria,
  setSourcePullRequests,
  sourcePullRequests,
  statusFilterOptions,
} from "./filter.ts";
import { listStatus } from "./status.ts";
import type { PullRequest } from "./types.ts";

afterEach(() => {
  resetFilterCriteria();
  setSourcePullRequests([]);
});

function pull(overrides: Partial<PullRequest> = {}): PullRequest {
  return {
    number: 1,
    title: "Title",
    url: "https://github.com/octocat/Hello-World/pull/1",
    author: "octocat",
    draft: false,
    state: "open",
    merged: false,
    createdAt: "2026-12-01T00:00:00Z",
    updatedAt: "2026-12-01T00:00:00Z",
    ...overrides,
  };
}

function numbers(pullRequests: readonly PullRequest[]): number[] {
  return pullRequests.map((pullRequest) => pullRequest.number);
}

const rows = [
  pull({ number: 1, author: "octocat", draft: false }),
  pull({ number: 2, author: "hubot", draft: true }),
  pull({ number: 3, author: "octocat", draft: true }),
];

describe("filterPullRequests", () => {
  it("filters by status alone", () => {
    expect(numbers(filterPullRequests(rows, { status: "draft", author: null }, listStatus))).toEqual([
      2, 3,
    ]);
    expect(numbers(filterPullRequests(rows, { status: "open", author: null }, listStatus))).toEqual([
      1,
    ]);
  });

  it("filters by author alone", () => {
    expect(
      numbers(filterPullRequests(rows, { status: null, author: "octocat" }, listStatus)),
    ).toEqual([1, 3]);
  });

  it("keeps only rows that match both status and author", () => {
    expect(
      numbers(filterPullRequests(rows, { status: "draft", author: "octocat" }, listStatus)),
    ).toEqual([3]);
  });

  it("returns no rows when nothing matches", () => {
    expect(
      filterPullRequests(rows, { status: "open", author: "hubot" }, listStatus),
    ).toEqual([]);
    expect(filterPullRequests(rows, { status: "closed", author: null }, listStatus)).toEqual([]);
  });

  it("returns every row, in the same order, when both criteria are unset", () => {
    const result = filterPullRequests(rows, { status: null, author: null }, listStatus);
    expect(result).not.toBe(rows);
    expect(result).toEqual(rows);
  });

  it("does not mutate the input or read the stored criteria", () => {
    const input = [...rows];
    setFilterCriteria({ status: "changes_requested", author: "hubot" });

    expect(filterPullRequests(input, { status: null, author: null }, listStatus)).toEqual(rows);
    expect(input).toEqual(rows);
  });

  it("classifies rows with the status function it is given", () => {
    const labeled = [
      pull({ number: 1, draft: true, merged: false }),
      pull({ number: 2, draft: false, merged: true }),
    ];
    const statusOf = (pullRequest: PullRequest) => (pullRequest.merged ? "merged" : "waiting");

    expect(numbers(filterPullRequests(labeled, { status: "merged", author: null }, statusOf))).toEqual([
      2,
    ]);
    expect(numbers(filterPullRequests(labeled, { status: "waiting", author: null }, statusOf))).toEqual([
      1,
    ]);
  });
});

describe("filter choices", () => {
  it("builds author choices from the given rows", () => {
    const loaded = [
      pull({ author: "octocat" }),
      pull({ author: "hubot" }),
      pull({ author: "octocat" }),
      pull({ author: "" }),
    ];

    expect(authorOptions(loaded)).toEqual(["", "hubot", "octocat"]);
    expect(authorFilterOptions(loaded, null)).toEqual([
      { value: ALL_VALUE, label: "すべて" },
      { value: authorOptionValue(""), label: "（作成者不明）" },
      { value: authorOptionValue("hubot"), label: "hubot" },
      { value: authorOptionValue("octocat"), label: "octocat" },
    ]);
  });

  it("keeps the selected author when that login is not in the rows", () => {
    expect(authorFilterOptions(rows, "ghost").map((option) => option.label)).toEqual([
      "すべて",
      "ghost",
      "hubot",
      "octocat",
    ]);
  });

  it("lists the status keys it is given, plus すべて", () => {
    expect(statusFilterOptions(["open", "draft"])).toEqual([
      { value: ALL_VALUE, label: "すべて" },
      { value: "open", label: "open" },
      { value: "draft", label: "draft" },
    ]);
  });

  it("reads すべて, a status key, and an author control back into criteria", () => {
    expect(criteriaFromControls(ALL_VALUE, ALL_VALUE)).toEqual({ status: null, author: null });
    expect(criteriaFromControls("changes_requested", authorOptionValue("octocat"))).toEqual({
      status: "changes_requested",
      author: "octocat",
    });
    expect(criteriaFromControls("approved", authorOptionValue(""))).toEqual({
      status: "approved",
      author: "",
    });
  });
});

describe("stored criteria", () => {
  it("round-trips a copy and resets to every row", () => {
    setFilterCriteria({ status: "changes_requested", author: "octocat" });
    const stored = filterCriteria();
    stored.status = "approved";

    expect(filterCriteria()).toEqual({ status: "changes_requested", author: "octocat" });
    resetFilterCriteria();
    expect(filterCriteria()).toEqual({ status: null, author: null });
  });

  it("remembers the rows last given to the draw entry", () => {
    setSourcePullRequests(rows);
    expect(sourcePullRequests()).toBe(rows);
  });
});
