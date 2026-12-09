import { afterEach, describe, expect, it, vi } from "vitest";
import { GitHubRequestError } from "./github.ts";
import { loadDashboardPullRequests } from "./loadDashboard.ts";
import { reviewStatusOf } from "./reviewStatus.ts";

afterEach(() => {
  vi.unstubAllGlobals();
});

function pull(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    number: 7,
    title: "Add dashboard",
    html_url: "https://github.com/octocat/Hello-World/pull/7",
    user: { login: "octocat" },
    draft: false,
    state: "open",
    merged_at: null,
    created_at: "2026-12-01T00:00:00Z",
    updated_at: "2026-12-02T00:00:00Z",
    ...overrides,
  };
}

function review(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 1,
    user: { login: "ada" },
    state: "APPROVED",
    submitted_at: "2026-12-02T00:00:00Z",
    ...overrides,
  };
}

function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });
}

function stubFetch(handler: (url: string) => Response | Promise<Response>) {
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const headers = new Headers(init?.headers);
    expect(headers.has("Authorization")).toBe(false);
    return handler(url);
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

describe("loadDashboardPullRequests", () => {
  it("shows open pulls and at most 10 merged pulls, with one review call per open pull", async () => {
    const merged = Array.from({ length: 12 }, (_, index) =>
      pull({
        number: 100 + index,
        title: `Merged ${index}`,
        state: "closed",
        merged_at: "2026-12-08T00:00:00Z",
      }),
    );
    const fetchMock = stubFetch((url) => {
      if (url.includes("state=open")) {
        return json([
          pull({ number: 1, title: "Needs work" }),
          pull({ number: 2, title: "Looks good" }),
        ]);
      }
      if (url.includes("state=closed")) {
        return json([
          pull({ number: 1, state: "closed", merged_at: "2026-12-08T00:00:00Z" }),
          pull({ number: 50, state: "closed", merged_at: null }),
          ...merged,
        ]);
      }
      if (url.includes("/pulls/1/reviews")) {
        return json([review({ user: { login: "bea" }, state: "CHANGES_REQUESTED" })]);
      }
      if (url.includes("/pulls/2/reviews")) return json([review()]);
      return json([]);
    });

    const rows = await loadDashboardPullRequests("octocat/Hello-World");

    // The closed page's first merged row reuses open PR 1, so it is dropped and does not appear twice.
    expect(rows.map((row) => row.number)).toEqual([1, 2, 100, 101, 102, 103, 104, 105, 106, 107, 108]);
    expect(reviewStatusOf(rows[0]!)).toBe("changes_requested");
    expect(reviewStatusOf(rows[1]!)).toBe("approved");
    expect(reviewStatusOf(rows[2]!)).toBe("merged");
    const urls = fetchMock.mock.calls.map((call) => String(call[0]));
    expect(urls.filter((url) => url.includes("/reviews")).sort()).toEqual([
      "https://api.github.com/repos/octocat/Hello-World/pulls/1/reviews?per_page=100",
      "https://api.github.com/repos/octocat/Hello-World/pulls/2/reviews?per_page=100",
    ]);
    expect(urls.filter((url) => url.includes("state=closed"))).toHaveLength(1);
  });

  it("follows the next page when the first page has no merged pull or more reviews", async () => {
    const closed = Array.from({ length: 100 }, (_, index) =>
      pull({ number: 300 + index, state: "closed", merged_at: null }),
    );
    stubFetch((url) => {
      if (url.includes("state=open")) return json([pull({ number: 7 })]);
      if (url.includes("state=closed") && url.includes("page=2")) {
        return json([pull({ number: 9, state: "closed", merged_at: "2026-12-08T00:00:00Z" })]);
      }
      if (url.includes("state=closed")) {
        return json(closed, 200, {
          Link: '<https://api.github.com/repos/octocat/Hello-World/pulls?state=closed&page=2>; rel="next"',
        });
      }
      if (url.includes("/reviews") && url.includes("page=2")) {
        return json([
          review({ id: 8, state: "APPROVED", submitted_at: "2026-12-04T00:00:00Z" }),
        ]);
      }
      if (url.includes("/reviews")) {
        return json(
          [review({ id: 3, state: "CHANGES_REQUESTED", submitted_at: "2026-12-01T00:00:00Z" })],
          200,
          {
            Link: '<https://api.github.com/repos/octocat/Hello-World/pulls/7/reviews?per_page=100&page=2>; rel="next"',
          },
        );
      }
      throw new Error(`unexpected ${url}`);
    });

    const rows = await loadDashboardPullRequests("octocat/Hello-World");

    expect(rows.map((row) => [row.number, reviewStatusOf(row)])).toEqual([
      [7, "approved"],
      [9, "merged"],
    ]);
  });

  it("rejects a rate limit while loading reviews", async () => {
    stubFetch((url) => {
      if (url.includes("/reviews")) return json({ message: "API rate limit exceeded" }, 403);
      if (url.includes("state=closed")) return json([]);
      return json([pull()]);
    });

    const error = await loadDashboardPullRequests("octocat/Hello-World").catch(
      (caught: unknown) => caught,
    );

    expect(error).toBeInstanceOf(GitHubRequestError);
    expect(error).toMatchObject({ kind: "rate_limit", status: 403 });
  });
});
