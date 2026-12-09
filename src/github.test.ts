import { afterEach, describe, expect, it, vi } from "vitest";
import {
  EMPTY_PULL_REQUESTS_MESSAGE,
  fetchOpenPullRequests,
  GitHubRequestError,
  githubErrorMessage,
} from "./github.ts";
import { LIST_STATUSES, listStatus } from "./status.ts";
import type { PullRequest } from "./types.ts";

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

function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });
}

function stubFetch(handler: (url: string, init?: RequestInit) => Response | Promise<Response>) {
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    return handler(url, init);
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

describe("fetchOpenPullRequests", () => {
  it("maps an API pull request onto PullRequest", async () => {
    stubFetch(() =>
      json([
        pull({
          draft: true,
          merged_at: "2026-12-03T00:00:00Z",
          merged: false,
        }),
      ]),
    );

    const [item] = await fetchOpenPullRequests("octocat/Hello-World");

    expect(item).toEqual<PullRequest>({
      number: 7,
      title: "Add dashboard",
      url: "https://github.com/octocat/Hello-World/pull/7",
      author: "octocat",
      draft: true,
      state: "open",
      merged: false,
      createdAt: "2026-12-01T00:00:00Z",
      updatedAt: "2026-12-02T00:00:00Z",
    });
  });

  it("treats a merged_at timestamp as merged and a missing user as an empty login", async () => {
    stubFetch(() => json([pull({ user: null, draft: false, merged_at: "2026-12-03T00:00:00Z" })]));

    const [item] = await fetchOpenPullRequests("octocat/Hello-World");

    expect(item?.author).toBe("");
    expect(item?.draft).toBe(false);
    expect(item?.merged).toBe(true);
    expect(item?.state).toBe("open");
  });

  it("returns an empty list when the repository has no open pull requests", async () => {
    stubFetch(() => json([]));

    await expect(fetchOpenPullRequests("octocat/Hello-World")).resolves.toEqual([]);
  });

  it("requests open pulls without an authorization header and follows the next page", async () => {
    const fetchMock = stubFetch((url) => {
      if (url.endsWith("page=2")) return json([pull({ number: 8, title: "Second" })]);
      return json([pull()], 200, {
        Link: '<https://api.github.com/repos/octocat/Hello-World/pulls?state=open&per_page=100&page=2>; rel="next"',
      });
    });

    const pulls = await fetchOpenPullRequests(" octocat/Hello-World ");

    expect(pulls.map((item) => item.number)).toEqual([7, 8]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const [url, init] = fetchMock.mock.calls[0] ?? [];
    expect(url).toBe(
      "https://api.github.com/repos/octocat/Hello-World/pulls?state=open&per_page=100",
    );
    const headers = new Headers(init?.headers);
    expect(headers.get("Accept")).toBe("application/vnd.github+json");
    expect(headers.has("Authorization")).toBe(false);
  });

  it("rejects a missing repository", async () => {
    stubFetch(() => json({ message: "Not Found" }, 404));

    const error = await fetchOpenPullRequests("octocat/missing").catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(GitHubRequestError);
    expect(error).toMatchObject({ kind: "not_found", status: 404 });
    expect(githubErrorMessage(error)).toBe(
      "リポジトリが見つかりません。owner/repo を確認してください。",
    );
  });

  it.each([403, 429])("rejects HTTP %s as a rate limit", async (status) => {
    stubFetch(() => json({ message: "API rate limit exceeded" }, status));

    const error = await fetchOpenPullRequests("octocat/Hello-World").catch(
      (caught: unknown) => caught,
    );

    expect(error).toMatchObject({ kind: "rate_limit", status });
    expect(githubErrorMessage(error)).toBe(
      "GitHub API のレート制限に達しました。しばらく時間をおいてから再度お試しください。",
    );
  });

  it("rejects a non-list payload and a network failure as unavailable", async () => {
    stubFetch(() => json({ message: "nope" }, 200));
    await expect(fetchOpenPullRequests("octocat/Hello-World")).rejects.toMatchObject({
      kind: "unavailable",
    });

    stubFetch(() => {
      throw new TypeError("offline");
    });
    const error = await fetchOpenPullRequests("octocat/Hello-World").catch(
      (caught: unknown) => caught,
    );
    expect(error).toMatchObject({ kind: "unavailable" });
    expect(githubErrorMessage(error)).toBe(
      "プルリクエストを取得できませんでした。しばらく時間をおいてから再度お試しください。",
    );
    expect(githubErrorMessage(new Error("other"))).toBe(
      "プルリクエストを取得できませんでした。しばらく時間をおいてから再度お試しください。",
    );
  });

  it("rejects a repository name that is not owner/repo before calling the network", async () => {
    const fetchMock = stubFetch(() => json([]));

    await expect(fetchOpenPullRequests("not a repo")).rejects.toMatchObject({
      kind: "invalid_repository",
    });
    await expect(fetchOpenPullRequests("owner/repo/extra")).rejects.toMatchObject({
      kind: "invalid_repository",
    });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(githubErrorMessage(new GitHubRequestError("invalid_repository"))).toContain(
      "owner/repo",
    );
  });

  it("rejects a pull request object that is missing required fields", async () => {
    stubFetch(() => json([pull({ html_url: 12 })]));

    await expect(fetchOpenPullRequests("octocat/Hello-World")).rejects.toMatchObject({
      kind: "unavailable",
    });
  });
});

describe("listStatus", () => {
  const base: PullRequest = {
    number: 1,
    title: "Title",
    url: "https://github.com/octocat/Hello-World/pull/1",
    author: "octocat",
    draft: false,
    state: "open",
    merged: false,
    createdAt: "2026-12-01T00:00:00Z",
    updatedAt: "2026-12-01T00:00:00Z",
  };

  it("labels a draft separately from an open pull request", () => {
    expect(listStatus(base)).toBe("open");
    expect(listStatus({ ...base, draft: true })).toBe("draft");
    expect(LIST_STATUSES).toEqual(["open", "draft"]);
  });
});

describe("empty copy", () => {
  it("has a message for a repository with no open pull requests", () => {
    expect(EMPTY_PULL_REQUESTS_MESSAGE).toBe("開いているプルリクエストはありません。");
  });
});
