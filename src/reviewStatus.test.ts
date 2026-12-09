import { describe, expect, it } from "vitest";
import {
  REVIEW_STATUS_LABELS,
  REVIEW_STATUSES,
  classifyReviewStatus,
  listedStatusLabel,
  listedStatusOf,
  reviewStatusOf,
  type PullRequestReview,
} from "./reviewStatus.ts";

function review(overrides: Partial<PullRequestReview> = {}): PullRequestReview {
  return {
    id: 1,
    reviewer: "octocat",
    state: "COMMENTED",
    submittedAt: "2026-12-01T00:00:00Z",
    ...overrides,
  };
}

describe("classifyReviewStatus", () => {
  it("marks a merged pull request as merged even with a changes request", () => {
    expect(
      classifyReviewStatus({ merged: true }, [review({ state: "CHANGES_REQUESTED" })]),
    ).toBe("merged");
  });

  it("marks changes requested when any reviewer's latest review requests changes", () => {
    expect(
      classifyReviewStatus({ merged: false }, [
        review({ reviewer: "ada", state: "APPROVED" }),
        review({ id: 2, reviewer: "bea", state: "CHANGES_REQUESTED" }),
      ]),
    ).toBe("changes_requested");
  });

  it("marks approved when no latest review requests changes and one approves", () => {
    expect(
      classifyReviewStatus({ merged: false }, [
        review({ state: "APPROVED" }),
        review({ id: 2, reviewer: "bea", state: "COMMENTED" }),
      ]),
    ).toBe("approved");
  });

  it("marks awaiting review when nothing is approved or requesting changes", () => {
    expect(classifyReviewStatus({ merged: false }, [])).toBe("awaiting_review");
    expect(classifyReviewStatus({ merged: false }, [review({ state: "COMMENTED" })])).toBe(
      "awaiting_review",
    );
    expect(classifyReviewStatus({ merged: false }, [review({ reviewer: "" })])).toBe(
      "awaiting_review",
    );
  });

  it("uses the later approval when the same reviewer previously requested changes", () => {
    expect(
      classifyReviewStatus({ merged: false }, [
        review({ id: 2, state: "APPROVED", submittedAt: "2026-12-03T00:00:00Z" }),
        review({ id: 1, state: "CHANGES_REQUESTED", submittedAt: "2026-12-01T00:00:00Z" }),
      ]),
    ).toBe("approved");
  });

  it("breaks a timestamp tie by review id", () => {
    expect(
      classifyReviewStatus({ merged: false }, [
        review({ id: 4, state: "CHANGES_REQUESTED", submittedAt: "2026-12-02T00:00:00Z" }),
        review({ id: 9, state: "APPROVED", submittedAt: "2026-12-02T00:00:00Z" }),
      ]),
    ).toBe("approved");
  });

  it("keeps an approval when the same reviewer later leaves only a comment", () => {
    expect(
      classifyReviewStatus({ merged: false }, [
        review({ id: 1, state: "APPROVED", submittedAt: "2026-12-01T00:00:00Z" }),
        review({ id: 2, state: "COMMENTED", submittedAt: "2026-12-02T00:00:00Z" }),
        review({ id: 3, state: "PENDING", submittedAt: "2026-12-03T00:00:00Z" }),
      ]),
    ).toBe("approved");
  });

  it("keeps changes requested when that reviewer later comments and someone else approved", () => {
    expect(
      classifyReviewStatus({ merged: false }, [
        review({
          id: 1,
          reviewer: "ada",
          state: "CHANGES_REQUESTED",
          submittedAt: "2026-12-01T00:00:00Z",
        }),
        review({
          id: 2,
          reviewer: "ada",
          state: "COMMENTED",
          submittedAt: "2026-12-03T00:00:00Z",
        }),
        review({
          id: 3,
          reviewer: "bea",
          state: "APPROVED",
          submittedAt: "2026-12-02T00:00:00Z",
        }),
      ]),
    ).toBe("changes_requested");
  });

  it("marks awaiting review when every reviewer only commented", () => {
    expect(
      classifyReviewStatus({ merged: false }, [
        review({ id: 1, reviewer: "ada", state: "COMMENTED" }),
        review({ id: 2, reviewer: "bea", state: "COMMENTED", submittedAt: "2026-12-04T00:00:00Z" }),
      ]),
    ).toBe("awaiting_review");
  });
});

describe("reviewStatusOf", () => {
  it("reads reviews attached to the row and falls back to an empty list", () => {
    expect(reviewStatusOf({ merged: false, reviews: [review({ state: "APPROVED" })] })).toBe(
      "approved",
    );
    expect(reviewStatusOf({ merged: true })).toBe("merged");
  });
});

describe("listedStatusOf", () => {
  it("shows a null status as unfetched, a loaded status as is, and classifies a row without one", () => {
    expect(listedStatusOf({ merged: false, reviews: [], status: null })).toBe("unfetched");
    expect(listedStatusLabel("unfetched")).toBe("状態未取得");
    expect(listedStatusOf({ merged: false, reviews: [], status: "approved" })).toBe("approved");
    expect(
      listedStatusOf({ merged: false, reviews: [review({ state: "CHANGES_REQUESTED" })] }),
    ).toBe("changes_requested");
    expect(REVIEW_STATUSES).not.toContain("unfetched");
  });
});

describe("REVIEW_STATUS_LABELS", () => {
  it("names each status in Japanese", () => {
    expect(REVIEW_STATUS_LABELS).toEqual({
      awaiting_review: "レビュー待ち",
      changes_requested: "要修正",
      approved: "合格",
      merged: "マージ済み",
    });
  });
});
