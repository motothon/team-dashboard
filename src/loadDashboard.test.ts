import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GitHubRequestError } from "./github.ts";
import { type DashboardLoad, loadDashboardPullRequests } from "./loadDashboard.ts";
import { classifyReviewStatus, listedStatusOf, reviewStatusOf } from "./reviewStatus.ts";

beforeEach(() => {
  vi.stubGlobal("localStorage", memoryStorage());
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const RESET_SECONDS = 1_796_000_000;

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

/** Like GitHub: each response carries the count left after that request. */
function rateCounter(remaining: number): () => Record<string, string> {
  return () => {
    remaining = Math.max(0, remaining - 1);
    return {
      "x-ratelimit-limit": "60",
      "x-ratelimit-remaining": String(remaining),
      "x-ratelimit-reset": String(RESET_SECONDS),
    };
  };
}

/** 100 per page, with a Link header while more remain. */
function listPage(items: unknown[], url: string, headers: Record<string, string> = {}): Response {
  const page = Number(new URL(url).searchParams.get("page") ?? "1");
  const next = `${url.replace(/&page=\d+/, "")}&page=${page + 1}`;
  const link: Record<string, string> =
    items.length > page * 100 ? { Link: `<${next}>; rel="next"` } : {};
  return json(items.slice((page - 1) * 100, page * 100), 200, { ...headers, ...link });
}

function minute(offset: number): string {
  return new Date(Date.UTC(2026, 11, 1, 0, offset)).toISOString().replace(".000Z", "Z");
}

function reviewedNumbers(fetchMock: ReturnType<typeof stubFetch>): number[] {
  return fetchMock.mock.calls
    .map((call) => /\/pulls\/(\d+)\/reviews/.exec(String(call[0]))?.[1])
    .filter((number) => number !== undefined)
    .map(Number);
}

function statuses(load: DashboardLoad): [number, string][] {
  return load.pullRequests.map((row) => [row.number, listedStatusOf(row)]);
}

function newestFirst(pulls: Record<string, unknown>[]): number[] {
  return [...pulls]
    .sort(
      (a, b) =>
        String(b.updated_at).localeCompare(String(a.updated_at)) ||
        Number(a.number) - Number(b.number),
    )
    .map((item) => Number(item.number));
}

function memoryStorage(): Storage {
  const items = new Map<string, string>();
  return {
    get length() {
      return items.size;
    },
    clear: () => items.clear(),
    getItem: (key) => items.get(key) ?? null,
    key: (index) => [...items.keys()][index] ?? null,
    removeItem: (key) => {
      items.delete(key);
    },
    setItem: (key, value) => {
      items.set(key, String(value));
    },
  };
}

async function settle(): Promise<void> {
  for (let tick = 0; tick < 5; tick += 1) await new Promise((resolve) => setTimeout(resolve, 0));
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

    const { pullRequests: rows } = await loadDashboardPullRequests("octocat/Hello-World");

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

    const { pullRequests: rows } = await loadDashboardPullRequests("octocat/Hello-World");

    expect(rows.map((row) => [row.number, reviewStatusOf(row)])).toEqual([
      [7, "approved"],
      [9, "merged"],
    ]);
  });

  it("returns the rows when a review hits the rate limit", async () => {
    const nextHeaders = rateCounter(10);
    stubFetch((url) => {
      if (url.includes("/reviews")) {
        return json({ message: "API rate limit exceeded" }, 403, rateCounter(1)());
      }
      if (url.includes("state=closed")) {
        return json(
          [pull({ number: 9, state: "closed", merged_at: "2026-12-08T00:00:00Z" })],
          200,
          nextHeaders(),
        );
      }
      return json([pull()], 200, nextHeaders());
    });

    const load = await loadDashboardPullRequests("octocat/Hello-World");

    expect(load.hitRateLimit).toBe(true);
    expect(load.rateLimit).toEqual({ limit: 60, remaining: 0, resetAtMs: RESET_SECONDS * 1000 });
    expect(statuses(load)).toEqual([
      [7, "unfetched"],
      [9, "merged"],
    ]);
  });
});

describe("loadDashboardPullRequests within the rate limit", () => {
  it("spends the remaining count on the newest reviews and leaves the rest unfetched", async () => {
    const open = Array.from({ length: 150 }, (_, index) =>
      pull({ number: index + 1, updated_at: minute((index * 37) % 150) }),
    );
    const nextHeaders = rateCounter(60);
    let firstRemaining: number | undefined;
    const fetchMock = stubFetch((url) => {
      const headers = nextHeaders();
      firstRemaining ??= Number(headers["x-ratelimit-remaining"]);
      if (url.includes("state=open")) return listPage(open, url, headers);
      return json([], 200, headers);
    });

    const load = await loadDashboardPullRequests("expressjs/express");

    expect(firstRemaining).toBe(59);
    expect(fetchMock.mock.calls.length).toBeLessThanOrEqual(59 + 1);
    // 2 open pages + 1 closed page leave 57; the next display's lists keep 2 + 2 of them.
    const budget = 57 - (2 + 2);
    expect(load.requestCount).toBe(3 + budget);
    expect(fetchMock).toHaveBeenCalledTimes(3 + budget);
    const newest = newestFirst(open);
    expect(reviewedNumbers(fetchMock)).toEqual(newest.slice(0, budget));
    const unfetched = statuses(load)
      .filter(([, status]) => status === "unfetched")
      .map(([number]) => number);
    expect(unfetched.sort((a, b) => a - b)).toEqual(newest.slice(budget).sort((a, b) => a - b));
    expect(load.pullRequests).toHaveLength(150);
    expect(load.rateLimit).toEqual({ limit: 60, remaining: 4, resetAtMs: RESET_SECONDS * 1000 });
    expect(load.hitRateLimit).toBe(false);
  });

  it("does not classify or store a review list cut short by the budget", async () => {
    const open = [
      pull({ number: 7, updated_at: minute(3) }),
      pull({ number: 8, updated_at: minute(2) }),
      pull({ number: 9, updated_at: minute(1) }),
    ];
    let nextHeaders = rateCounter(7);
    const fetchMock = stubFetch((url) => {
      const headers = nextHeaders();
      if (url.includes("state=open")) return json(open, 200, headers);
      if (url.includes("state=closed")) return json([], 200, headers);
      if (url.includes("/pulls/7/reviews") && url.includes("page=2")) {
        return json([review({ id: 2, submitted_at: "2026-12-03T00:00:00Z" })], 200, headers);
      }
      if (url.includes("/pulls/7/reviews")) {
        return json([review({ id: 1, state: "CHANGES_REQUESTED" })], 200, {
          ...headers,
          Link: `<${url}&page=2>; rel="next"`,
        });
      }
      return json([review()], 200, headers);
    });

    const first = await loadDashboardPullRequests("octocat/Hello-World");

    // 7 left: the two lists leave 5, and 1 open page + 2 closed pages are kept, so 2 review calls.
    expect(reviewedNumbers(fetchMock)).toEqual([7, 8]);
    expect(statuses(first)).toEqual([
      [7, "unfetched"],
      [8, "approved"],
      [9, "unfetched"],
    ]);

    nextHeaders = rateCounter(60);
    fetchMock.mockClear();
    const second = await loadDashboardPullRequests("octocat/Hello-World");

    expect(reviewedNumbers(fetchMock).sort()).toEqual([7, 7, 9]);
    expect(statuses(second)).toEqual([
      [7, "approved"],
      [8, "approved"],
      [9, "approved"],
    ]);
  });

  it.each([403, 429])(
    "starts no request after a review %s and keeps the reviews already in flight",
    async (status) => {
      const open = Array.from({ length: 8 }, (_, index) =>
        pull({ number: index + 1, updated_at: minute(index) }),
      );
      const pending: { respond: (response: Response) => void }[] = [];
      const fetchMock = stubFetch((url) => {
        if (url.includes("state=open")) return json(open);
        if (url.includes("state=closed")) return json([]);
        return new Promise<Response>((resolve) => pending.push({ respond: resolve }));
      });

      const loading = loadDashboardPullRequests("expressjs/express");
      await vi.waitFor(() => expect(pending).toHaveLength(4));
      await settle();
      expect(pending).toHaveLength(4);

      pending[0]!.respond(json({ message: "API rate limit exceeded" }, status));
      await settle();
      expect(fetchMock).toHaveBeenCalledTimes(2 + 4);
      for (const request of pending.slice(1)) request.respond(json([review()]));
      const load = await loading;

      expect(fetchMock).toHaveBeenCalledTimes(2 + 4);
      expect(reviewedNumbers(fetchMock)).toEqual([8, 7, 6, 5]);
      expect(load.hitRateLimit).toBe(true);
      expect(statuses(load)).toEqual([
        [1, "unfetched"],
        [2, "unfetched"],
        [3, "unfetched"],
        [4, "unfetched"],
        [5, "approved"],
        [6, "approved"],
        [7, "approved"],
        [8, "unfetched"],
      ]);
    },
  );

  it("ignores a later review error once a review hit the rate limit", async () => {
    const open = Array.from({ length: 6 }, (_, index) =>
      pull({ number: index + 1, updated_at: minute(index) }),
    );
    const pending: { respond: (response: Response) => void }[] = [];
    stubFetch((url) => {
      if (url.includes("state=open")) return json(open);
      if (url.includes("state=closed")) return json([]);
      return new Promise<Response>((resolve) => pending.push({ respond: resolve }));
    });

    const loading = loadDashboardPullRequests("expressjs/express");
    await vi.waitFor(() => expect(pending).toHaveLength(4));
    pending[0]!.respond(json({ message: "API rate limit exceeded" }, 429));
    await settle();
    pending[1]!.respond(json({ message: "Server Error" }, 500));
    pending[2]!.respond(json([review()]));
    pending[3]!.respond(json([review({ state: "CHANGES_REQUESTED" })]));
    const load = await loading;

    expect(load.hitRateLimit).toBe(true);
    expect(statuses(load)).toEqual([
      [1, "unfetched"],
      [2, "unfetched"],
      [3, "changes_requested"],
      [4, "approved"],
      [5, "unfetched"],
      [6, "unfetched"],
    ]);
  });

  it("rejects a review error that comes before any rate limit", async () => {
    const open = Array.from({ length: 8 }, (_, index) => pull({ number: index + 1 }));
    const fetchMock = stubFetch((url) => {
      if (url.includes("state=open")) return json(open);
      if (url.includes("state=closed")) return json([]);
      return json({ message: "Server Error" }, 500);
    });

    const error = await loadDashboardPullRequests("expressjs/express").catch(
      (caught: unknown) => caught,
    );

    expect(error).toBeInstanceOf(GitHubRequestError);
    expect(error).toMatchObject({ kind: "unavailable", status: 500 });
    expect(reviewedNumbers(fetchMock).length).toBeLessThanOrEqual(4);
  });

  it.each([
    [3, 1],
    [150, 2],
  ])(
    "returns %i open pulls 状態未取得 without the closed list when %i open pages leave no calls",
    async (openCount, pages) => {
      const open = Array.from({ length: openCount }, (_, index) => pull({ number: index + 1 }));
      const nextHeaders = rateCounter(pages);
      const fetchMock = stubFetch((url) => {
        if (url.includes("state=open")) return listPage(open, url, nextHeaders());
        return json({ message: "API rate limit exceeded" }, 403, rateCounter(0)());
      });

      const load = await loadDashboardPullRequests("expressjs/express");

      expect(load.closedList).toBe("unfetched");
      expect(statuses(load)).toEqual(
        Array.from({ length: openCount }, (_, index) => [index + 1, "unfetched"]),
      );
      expect(load.requestCount).toBe(pages);
      expect(load.rateLimit).toEqual({ limit: 60, remaining: 0, resetAtMs: RESET_SECONDS * 1000 });
      expect(load.hitRateLimit).toBe(false);
      const urls = fetchMock.mock.calls.map((call) => String(call[0]));
      expect(urls.filter((url) => url.includes("state=closed") || url.includes("/reviews"))).toEqual([]);
      expect(fetchMock).toHaveBeenCalledTimes(pages);
    },
  );

  it.each([
    ["open", 1],
    ["closed", 2],
  ])("rejects a rate limit on the %s list before any review call", async (list, calls) => {
    const exhausted = rateCounter(1);
    const fetchMock = stubFetch((url) => {
      if (url.includes(`state=${list}`)) {
        return json({ message: "API rate limit exceeded" }, 403, exhausted());
      }
      if (url.includes("state=")) return json([pull()]);
      return json([]);
    });

    const error = await loadDashboardPullRequests("octocat/Hello-World").catch(
      (caught: unknown) => caught,
    );

    expect(error).toBeInstanceOf(GitHubRequestError);
    expect(error).toMatchObject({ kind: "rate_limit", status: 403 });
    expect(fetchMock).toHaveBeenCalledTimes(calls);
    expect(reviewedNumbers(fetchMock)).toEqual([]);
  });
});

describe("load stays inside the remaining count from the first response", () => {
  async function loadWithRemaining(start: number, openCount: number) {
    let left = start;
    let known = false;
    let forbiddenAfterKnown = 0;
    const open = Array.from({ length: openCount }, (_, index) =>
      pull({ number: index + 1, updated_at: minute(index) }),
    );
    const headers = (remaining: number) => ({
      "x-ratelimit-limit": "60",
      "x-ratelimit-remaining": String(remaining),
      "x-ratelimit-reset": String(RESET_SECONDS),
    });
    const fetchMock = stubFetch((url) => {
      if (known && left <= 0) {
        forbiddenAfterKnown += 1;
        return json({ message: "API rate limit exceeded" }, 403, headers(0));
      }
      if (left <= 0) {
        known = true;
        return json({ message: "API rate limit exceeded" }, 403, headers(0));
      }
      left -= 1;
      known = true;
      const quota = headers(left);
      if (url.includes("state=open")) return listPage(open, url, quota);
      if (url.includes("state=closed")) {
        return json(
          [pull({ number: 900, state: "closed", merged_at: "2026-12-08T00:00:00Z" })],
          200,
          quota,
        );
      }
      return json([review()], 200, quota);
    });

    const outcome = await loadDashboardPullRequests(
      openCount > 100 ? "expressjs/express" : "ljharb/qs",
    ).then(
      (load) => ({ ok: true as const, load }),
      (error: unknown) => ({ ok: false as const, error }),
    );

    expect(fetchMock.mock.calls.length).toBeLessThanOrEqual(Math.max(start, 1));
    expect(forbiddenAfterKnown).toBe(0);
    return outcome;
  }

  type Outcome = Awaited<ReturnType<typeof loadWithRemaining>>;

  function expectOpenRowsUnfetched(outcome: Outcome, openCount: number): void {
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.load.closedList).toBe("unfetched");
    expect(outcome.load.hitRateLimit).toBe(false);
    expect(statuses(outcome.load)).toEqual(
      Array.from({ length: openCount }, (_, index) => [index + 1, "unfetched"]),
    );
  }

  it.each([0, 1, 2, 3, 4, 5, 60])(
    "express with %i calls left makes no 403 after the remaining count is known",
    async (start) => {
      const outcome = await loadWithRemaining(start, 150);
      if (start >= 3) {
        expect(outcome.ok).toBe(true);
        if (outcome.ok) expect(outcome.load.hitRateLimit).toBe(false);
      } else if (start === 2) {
        expectOpenRowsUnfetched(outcome, 150);
      } else {
        expect(outcome.ok).toBe(false);
        if (!outcome.ok) {
          expect(outcome.error).toMatchObject({ kind: "rate_limit", status: 403 });
          expect(outcome.error).toMatchObject({
            rateLimit: { limit: 60, remaining: 0, resetAtMs: RESET_SECONDS * 1000 },
          });
        }
      }
    },
  );

  it.each([0, 1, 2, 3, 4, 5, 60])(
    "qs with %i calls left makes no 403 after the remaining count is known",
    async (start) => {
      const outcome = await loadWithRemaining(start, 10);
      if (start >= 2) {
        expect(outcome.ok).toBe(true);
        if (outcome.ok && start === 60) {
          expect(outcome.load.pullRequests.filter((row) => row.status !== null).length).toBeGreaterThan(10);
        }
      } else if (start === 1) {
        expectOpenRowsUnfetched(outcome, 10);
      } else {
        expect(outcome.ok).toBe(false);
        if (!outcome.ok) expect(outcome.error).toMatchObject({ kind: "rate_limit" });
      }
    },
  );
});

describe("loadDashboardPullRequests review cache", () => {
  const KEY = "team-dashboard:review-status:octocat/hello-world";

  it("skips reviews while updatedAt is unchanged and refetches only a changed pull", async () => {
    let open = [
      pull({ number: 1, updated_at: minute(1) }),
      pull({ number: 2, updated_at: minute(2) }),
      pull({ number: 3, updated_at: minute(3) }),
    ];
    let pull2Reviews = [review({ id: 1, user: { login: "bea" }, state: "CHANGES_REQUESTED" })];
    const fetchMock = stubFetch((url) => {
      if (url.includes("state=open")) return json(open);
      if (url.includes("state=closed")) return json([]);
      if (url.includes("/pulls/1/reviews")) return json([review()]);
      if (url.includes("/pulls/2/reviews")) return json(pull2Reviews);
      return json([]);
    });

    const first = await loadDashboardPullRequests("octocat/Hello-World");
    expect(statuses(first)).toEqual([
      [1, "approved"],
      [2, "changes_requested"],
      [3, "awaiting_review"],
    ]);

    fetchMock.mockClear();
    const second = await loadDashboardPullRequests("octocat/Hello-World");
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(reviewedNumbers(fetchMock)).toEqual([]);
    expect(statuses(second)).toEqual(statuses(first));

    open = [open[0]!, pull({ number: 2, updated_at: minute(9) }), open[2]!];
    pull2Reviews = [
      ...pull2Reviews,
      review({ id: 2, user: { login: "bea" }, submitted_at: "2026-12-05T00:00:00Z" }),
    ];
    fetchMock.mockClear();
    const third = await loadDashboardPullRequests("octocat/Hello-World");

    expect(reviewedNumbers(fetchMock)).toEqual([2]);
    const changed = third.pullRequests.find((row) => row.number === 2)!;
    expect(listedStatusOf(changed)).toBe(classifyReviewStatus(changed, changed.reviews));
    expect(statuses(third)).toEqual([
      [1, "approved"],
      [2, "approved"],
      [3, "awaiting_review"],
    ]);
  });

  it("stores known open statuses per repository and drops pulls that left the open list", async () => {
    let open = [pull({ number: 1 }), pull({ number: 2 })];
    const fetchMock = stubFetch((url) => {
      if (url.includes("state=open")) return json(open);
      if (url.includes("state=closed")) {
        return json([pull({ number: 5, state: "closed", merged_at: "2026-12-08T00:00:00Z" })]);
      }
      return json([review()]);
    });

    await loadDashboardPullRequests("octocat/Hello-World");
    expect(JSON.parse(localStorage.getItem(KEY)!)).toEqual({
      1: { updatedAt: "2026-12-02T00:00:00Z", status: "approved" },
      2: { updatedAt: "2026-12-02T00:00:00Z", status: "approved" },
    });

    open = [pull({ number: 1 })];
    fetchMock.mockClear();
    await loadDashboardPullRequests(" OctoCat/Hello-World ");
    expect(reviewedNumbers(fetchMock)).toEqual([]);
    expect(JSON.parse(localStorage.getItem(KEY)!)).toEqual({
      1: { updatedAt: "2026-12-02T00:00:00Z", status: "approved" },
    });

    fetchMock.mockClear();
    await loadDashboardPullRequests("octocat/Other");
    expect(reviewedNumbers(fetchMock)).toEqual([1]);
  });

  it("rejects a rate limit before the closed list when a review status is stored", async () => {
    localStorage.setItem(
      KEY,
      JSON.stringify({ 1: { updatedAt: "2026-12-02T00:00:00Z", status: "approved" } }),
    );
    const fetchMock = stubFetch((url) => {
      if (url.includes("state=open")) {
        return json([pull({ number: 1 }), pull({ number: 2 })], 200, rateCounter(1)());
      }
      return json({ message: "API rate limit exceeded" }, 403, rateCounter(0)());
    });

    const error = await loadDashboardPullRequests("octocat/Hello-World").catch(
      (caught: unknown) => caught,
    );

    expect(error).toBeInstanceOf(GitHubRequestError);
    expect(error).toMatchObject({ kind: "rate_limit" });
    const urls = fetchMock.mock.calls.map((call) => String(call[0]));
    expect(urls.filter((url) => url.includes("state=closed"))).toEqual([]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("rejects before the closed list on a refresh even when the saved map is empty", async () => {
    const fetchMock = stubFetch((url) => {
      if (url.includes("state=open")) {
        return json([pull({ number: 1 }), pull({ number: 2 })], 200, rateCounter(1)());
      }
      return json({ message: "API rate limit exceeded" }, 403, rateCounter(0)());
    });

    const error = await loadDashboardPullRequests("octocat/Hello-World", {
      hasDisplayedList: true,
    }).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(GitHubRequestError);
    expect(error).toMatchObject({ kind: "rate_limit" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0]?.[0])).toContain("state=open");
  });

  it("refetches stored entries it cannot use", async () => {
    const open = [1, 2, 3, 4, 5].map((number) => pull({ number }));
    const fetchMock = stubFetch((url) => {
      if (url.includes("state=open")) return json(open);
      if (url.includes("state=closed")) return json([]);
      return json([]);
    });
    const updatedAt = "2026-12-02T00:00:00Z";
    localStorage.setItem(
      KEY,
      JSON.stringify({
        1: { updatedAt, status: "approved" },
        2: { updatedAt, status: "unfetched" },
        3: { updatedAt, status: null },
        4: { status: "approved" },
        5: "approved",
      }),
    );

    const load = await loadDashboardPullRequests("octocat/Hello-World");
    expect(reviewedNumbers(fetchMock).sort()).toEqual([2, 3, 4, 5]);
    expect(statuses(load)[0]).toEqual([1, "approved"]);

    localStorage.setItem(KEY, "{not json");
    fetchMock.mockClear();
    await loadDashboardPullRequests("octocat/Hello-World");
    expect(reviewedNumbers(fetchMock).sort()).toEqual([1, 2, 3, 4, 5]);
  });

  it.each([
    ["missing", undefined],
    [
      "throwing",
      {
        getItem() {
          throw new Error("denied");
        },
        setItem() {
          throw new Error("quota");
        },
      },
    ],
  ])("loads every review when localStorage is %s", async (_, storage) => {
    vi.stubGlobal("localStorage", storage);
    const fetchMock = stubFetch((url) => {
      if (url.includes("state=open")) return json([pull({ number: 1 }), pull({ number: 2 })]);
      if (url.includes("state=closed")) return json([]);
      return json([review()]);
    });

    await loadDashboardPullRequests("octocat/Hello-World");
    const load = await loadDashboardPullRequests("octocat/Hello-World");

    expect(reviewedNumbers(fetchMock).sort()).toEqual([1, 1, 2, 2]);
    expect(statuses(load)).toEqual([
      [1, "approved"],
      [2, "approved"],
    ]);
  });
});
