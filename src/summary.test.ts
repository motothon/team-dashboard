import { describe, expect, it } from "vitest";
import { reviewStatusOf } from "./reviewStatus.ts";
import { listStatus } from "./status.ts";
import { summarizePullRequests } from "./summary.ts";
import type { PullRequest } from "./types.ts";

function pullRequest(overrides: Partial<PullRequest> = {}): PullRequest {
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

describe("summarizePullRequests", () => {
  it("counts several statuses, keeping a listed status at zero when unused", () => {
    const rows = [
      pullRequest({ number: 1, draft: false }),
      pullRequest({ number: 2, draft: true }),
      pullRequest({ number: 3, draft: false }),
      pullRequest({ number: 4, draft: true }),
      pullRequest({ number: 5, draft: false }),
    ];

    const summary = summarizePullRequests(rows, listStatus, ["open", "draft"]);

    expect(summary.total).toBe(5);
    expect(summary.byStatus).toEqual([
      { status: "open", count: 3 },
      { status: "draft", count: 2 },
    ]);
  });

  it("uses the supplied status function, so another set of keys can replace open/draft", () => {
    const statusOf = (row: PullRequest) => {
      if (row.merged) return "merged";
      if (row.draft) return "changes";
      if (row.state === "closed") return "approved";
      return "review";
    };
    const rows = [
      pullRequest({ number: 1 }),
      pullRequest({ number: 2, draft: true }),
      pullRequest({ number: 3, merged: true, state: "closed" }),
      pullRequest({ number: 4, state: "closed" }),
    ];

    const summary = summarizePullRequests(rows, statusOf, [
      "review",
      "changes",
      "approved",
      "merged",
    ]);

    expect(summary.byStatus).toEqual([
      { status: "review", count: 1 },
      { status: "changes", count: 1 },
      { status: "approved", count: 1 },
      { status: "merged", count: 1 },
    ]);
    expect(summary.byStatus.reduce((sum, item) => sum + item.count, 0)).toBe(summary.total);
  });

  it("still counts a status key that was not in the display list", () => {
    const summary = summarizePullRequests(
      [pullRequest({ number: 1, draft: true }), pullRequest({ number: 2 })],
      listStatus,
      ["open"],
    );

    expect(summary.byStatus).toEqual([
      { status: "open", count: 1 },
      { status: "draft", count: 1 },
    ]);
  });

  it("counts several authors, highest count first and ties by name", () => {
    const rows = [
      pullRequest({ number: 1, author: "zoe" }),
      pullRequest({ number: 2, author: "ada" }),
      pullRequest({ number: 3, author: "bea" }),
      pullRequest({ number: 4, author: "ada" }),
      pullRequest({ number: 5, author: "bea" }),
      pullRequest({ number: 6, author: "" }),
    ];

    const summary = summarizePullRequests(rows, () => "open", ["open"]);

    expect(summary.byAuthor).toEqual([
      { author: "ada", count: 2 },
      { author: "bea", count: 2 },
      { author: "", count: 1 },
      { author: "zoe", count: 1 },
    ]);
    expect(summary.byAuthor.reduce((sum, item) => sum + item.count, 0)).toBe(rows.length);
  });

  it("counts the four review statuses, including a status with no rows", () => {
    const rows = [
      pullRequest({ number: 1 }),
      {
        ...pullRequest({ number: 2 }),
        reviews: [
          { id: 1, reviewer: "ada", state: "APPROVED", submittedAt: "2026-12-02T00:00:00Z" },
        ],
      },
      {
        ...pullRequest({ number: 3 }),
        reviews: [
          {
            id: 2,
            reviewer: "bea",
            state: "CHANGES_REQUESTED",
            submittedAt: "2026-12-02T00:00:00Z",
          },
        ],
      },
      pullRequest({ number: 4, merged: true, state: "closed" }),
    ];

    const summary = summarizePullRequests(rows, reviewStatusOf, [
      "awaiting_review",
      "changes_requested",
      "approved",
      "merged",
    ]);

    expect(summary.byStatus).toEqual([
      { status: "awaiting_review", count: 1 },
      { status: "changes_requested", count: 1 },
      { status: "approved", count: 1 },
      { status: "merged", count: 1 },
    ]);
    expect(summary.total).toBe(4);
  });

  it("returns zeros and no authors when there are no pull requests", () => {
    expect(summarizePullRequests([], listStatus, ["open", "draft"])).toEqual({
      total: 0,
      byStatus: [
        { status: "open", count: 0 },
        { status: "draft", count: 0 },
      ],
      byAuthor: [],
    });
  });
});
