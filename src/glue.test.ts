// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { formatLocalTimestamp, REFRESH_INTERVAL_MS } from "./autoRefresh.ts";

const PAGE = `
  <form id="repo-form">
    <input id="repository" />
    <button id="submit" type="submit">表示</button>
  </form>
  <p id="updated-at"></p>
  <p id="rate-limit"></p>
  <button id="refresh-now" type="button">今すぐ更新</button>
  <p id="message"></p>
  <div id="filters" hidden>
    <select id="filter-status"></select>
    <select id="filter-author"></select>
  </div>
  <div id="pr-list"></div>
`;

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.resetModules();
  document.body.replaceChildren();
  localStorage.clear();
});

function pull(number: number, login: string | null, title: string, merged: boolean) {
  return {
    number,
    title,
    html_url: `https://github.com/ljharb/qs/pull/${number}`,
    user: login === null ? null : { login },
    draft: false,
    state: merged ? "closed" : "open",
    merged_at: merged ? "2026-12-08T00:00:00Z" : null,
    created_at: "2026-12-01T00:00:00Z",
    updated_at: "2026-12-02T00:00:00Z",
  };
}

function review(login: string, state: string) {
  return {
    id: 1,
    user: { login },
    state,
    submitted_at: "2026-12-03T00:00:00Z",
  };
}

const openPulls = [
  pull(1, "ada", "Needs changes", false),
  pull(2, "bea", "Looks good", false),
  ...Array.from({ length: 13 }, (_, index) => pull(index + 3, "ada", `Waiting ${index + 3}`, false)),
];

const mergedPulls = [
  ...Array.from({ length: 9 }, (_, index) => pull(index + 101, "cara", `Merged ${index + 101}`, true)),
  pull(110, null, "Merged unknown", true),
];

function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });
}

const RESET_SECONDS = 1_796_000_000;

function rateHeaders(remaining: number): Record<string, string> {
  return {
    "x-ratelimit-limit": "60",
    "x-ratelimit-remaining": String(remaining),
    "x-ratelimit-reset": String(RESET_SECONDS),
  };
}

function rateLine(remaining: number): string {
  return `残り ${remaining}/60（次に取れる時刻: ${formatLocalTimestamp(new Date(RESET_SECONDS * 1000))}）`;
}

function urlOf(input: RequestInfo | URL): string {
  return typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
}

function minute(offset: number): string {
  return new Date(Date.UTC(2026, 11, 1, 0, offset)).toISOString().replace(".000Z", "Z");
}

async function show(repository: string): Promise<void> {
  required<HTMLInputElement>("#repository").value = repository;
  required<HTMLFormElement>("#repo-form").dispatchEvent(
    new Event("submit", { bubbles: true, cancelable: true }),
  );
  await until(() => !refreshButton().disabled && summaryTotal() !== "");
}

describe("the combined dashboard", () => {
  it("filters without changing the summary, and a reload keeps merged rows", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    document.body.innerHTML = PAGE;

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const headers = new Headers(init?.headers);
      expect(headers.has("Authorization")).toBe(false);
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      const reviewMatch = /\/pulls\/(\d+)\/reviews/.exec(url);
      if (reviewMatch) {
        if (reviewMatch[1] === "1") return json([review("gus", "CHANGES_REQUESTED")]);
        if (reviewMatch[1] === "2") return json([review("gus", "APPROVED")]);
        return json([]);
      }
      if (url.includes("state=closed")) return json(mergedPulls);
      if (url.includes("state=open")) return json(openPulls);
      throw new Error(`unexpected ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    await import("./main.ts");
    const input = required<HTMLInputElement>("#repository");
    input.value = "ljharb/qs";
    required<HTMLFormElement>("#repo-form").dispatchEvent(
      new Event("submit", { bubbles: true, cancelable: true }),
    );
    await until(() => summaryTotal() === "合計 25件" && !refreshButton().disabled);
    await vi.advanceTimersByTimeAsync(0);

    const status = required<HTMLSelectElement>("#filter-status");
    const author = required<HTMLSelectElement>("#filter-author");
    expect([...status.options].map((option) => option.text)).toEqual([
      "すべて",
      "レビュー待ち",
      "要修正",
      "合格",
      "マージ済み",
    ]);
    expect(summaryTotal()).toBe("合計 25件");
    expect(summaryStatusLabels()).toEqual(["レビュー待ち", "要修正", "合格", "マージ済み"]);
    expect(summaryStatusCounts()).toEqual(["13件", "1件", "1件", "10件"]);
    expect(document.body.textContent).toContain("（作成者不明）");
    expect(document.body.textContent).not.toContain("（不明）");
    expect(rowLabels()).toContain("マージ済み");

    choose(status, "要修正");
    expect(summaryTotal()).toBe("合計 25件");
    expect(summaryStatusCounts()).toEqual(["13件", "1件", "1件", "10件"]);
    expect(rowLabels()).toEqual(["要修正"]);

    choose(status, "マージ済み");
    choose(author, "ada");
    expect(summaryTotal()).toBe("合計 25件");
    expect(document.querySelector(".pr-summary")).not.toBeNull();
    expect(rowLabels()).toEqual([]);
    expect(document.querySelector(".pr-filter-empty")?.textContent).toBe(
      "該当するプルリクエストはありません。",
    );

    choose(status, "すべて");
    choose(author, "すべて");
    expect(rowLabels().filter((label) => label === "マージ済み")).toHaveLength(10);

    const loadsBeforeRefresh = openListLoads();
    required<HTMLButtonElement>("#refresh-now").click();
    await until(() => openListLoads() > loadsBeforeRefresh);
    expect(openListLoads()).toBeGreaterThan(loadsBeforeRefresh);
    expect(rowLabels().filter((label) => label === "マージ済み")).toHaveLength(10);
    expect(summaryTotal()).toBe("合計 25件");

    const loadsBeforeInterval = openListLoads();
    await vi.advanceTimersByTimeAsync(REFRESH_INTERVAL_MS);
    await until(() => openListLoads() > loadsBeforeInterval);
    expect(openListLoads()).toBeGreaterThan(loadsBeforeInterval);
    expect(rowLabels().filter((label) => label === "マージ済み")).toHaveLength(10);
    expect(summaryTotal()).toBe("合計 25件");
  });

  it("keeps the error after a failed reload when the filter changes", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    document.body.innerHTML = PAGE;

    let openLoads = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
        if (url.includes("/reviews")) return json([]);
        if (url.includes("state=closed")) return json(mergedPulls);
        if (url.includes("state=open")) {
          openLoads += 1;
          if (openLoads > 1) {
            return new Response(JSON.stringify({ message: "rate limit" }), { status: 403 });
          }
          return json(openPulls);
        }
        throw new Error(`unexpected ${url}`);
      }),
    );

    await import("./main.ts");
    const input = required<HTMLInputElement>("#repository");
    input.value = "ljharb/qs";
    required<HTMLFormElement>("#repo-form").dispatchEvent(
      new Event("submit", { bubbles: true, cancelable: true }),
    );
    await until(() => summaryTotal() === "合計 25件" && !refreshButton().disabled);
    await vi.advanceTimersByTimeAsync(0);

    const updatedAt = required<HTMLParagraphElement>("#updated-at").textContent;
    refreshButton().click();
    await until(() => messageText().includes("レート制限"));

    expect(required<HTMLParagraphElement>("#message").dataset.kind).toBe("rate_limit");
    expect(required<HTMLParagraphElement>("#updated-at").textContent).toBe(updatedAt);
    expect(rowLabels().filter((label) => label === "マージ済み")).toHaveLength(10);
    expect(summaryTotal()).toBe("合計 25件");

    choose(required<HTMLSelectElement>("#filter-status"), "マージ済み");
    expect(messageText()).toContain("レート制限");
    expect(required<HTMLParagraphElement>("#message").dataset.kind).toBe("rate_limit");
    expect(rowLabels()).toEqual(Array.from({ length: 10 }, () => "マージ済み"));
    expect(summaryTotal()).toBe("合計 25件");

    choose(required<HTMLSelectElement>("#filter-status"), "すべて");
    expect(messageText()).toContain("レート制限");
    expect(rowLabels().filter((label) => label === "マージ済み")).toHaveLength(10);
  });
});

describe("the dashboard within the rate limit", () => {
  it("reviews the newest pulls the remaining count allows and shows the rest 状態未取得", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    document.body.innerHTML = PAGE;
    const open = Array.from({ length: 150 }, (_, index) => ({
      ...pull(index + 1, "ada", `Pull ${index + 1}`, false),
      updated_at: minute((index * 37) % 150),
    }));
    let remaining = 60;
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = urlOf(input);
      remaining -= 1;
      const headers = rateHeaders(remaining);
      if (url.includes("state=open") && url.includes("page=2")) {
        return json(open.slice(100), 200, headers);
      }
      if (url.includes("state=open")) {
        return json(open.slice(0, 100), 200, { ...headers, Link: `<${url}&page=2>; rel="next"` });
      }
      return json([], 200, headers);
    });
    vi.stubGlobal("fetch", fetchMock);

    await import("./main.ts");
    await show("expressjs/express");

    expect(fetchMock.mock.calls.length).toBeLessThanOrEqual(59 + 1);
    expect(required<HTMLParagraphElement>("#rate-limit").textContent).toBe(rateLine(4));
    expect(messageText()).toBe("");
    expect(summaryTotal()).toBe("合計 150件");
    expect(summaryStatusLabels()).toEqual(["レビュー待ち", "要修正", "合格", "マージ済み", "状態未取得"]);
    expect(summaryStatusCounts()).toEqual(["53件", "0件", "0件", "0件", "97件"]);
    const newest = [...open]
      .sort((a, b) => b.updated_at.localeCompare(a.updated_at))
      .map((item) => String(item.number));
    const labels = rowLabelsByNumber();
    expect(newest.slice(0, 53).map((number) => labels[number])).toEqual(
      Array.from({ length: 53 }, () => "レビュー待ち"),
    );
    expect(newest.slice(53).map((number) => labels[number])).toEqual(
      Array.from({ length: 97 }, () => "状態未取得"),
    );
  });

  it("keeps the statuses it got after a review 403 and says the rest are 状態未取得", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    document.body.innerHTML = PAGE;
    const open = Array.from({ length: 8 }, (_, index) => ({
      ...pull(index + 1, "ada", `Pull ${index + 1}`, false),
      updated_at: minute(index),
    }));
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = urlOf(input);
      if (url.includes("/pulls/8/reviews")) {
        return json({ message: "API rate limit exceeded" }, 403, rateHeaders(0));
      }
      if (url.includes("/reviews")) return json([review("gus", "APPROVED")]);
      if (url.includes("state=closed")) return json([], 200, rateHeaders(48));
      if (url.includes("state=open")) return json(open, 200, rateHeaders(49));
      throw new Error(`unexpected ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    await import("./main.ts");
    await show("expressjs/express");

    expect(messageText()).toBe(
      "GitHub API の呼び出し上限に達しました。取得できた状態だけを表示し、残りは状態未取得です。",
    );
    expect(required<HTMLParagraphElement>("#message").dataset.kind).toBe("rate_limit");
    expect(rowLabelsByNumber()).toEqual({
      1: "状態未取得",
      2: "状態未取得",
      3: "状態未取得",
      4: "状態未取得",
      5: "合格",
      6: "合格",
      7: "合格",
      8: "状態未取得",
    });
    const reviewCalls = fetchMock.mock.calls.filter((call) => urlOf(call[0]).includes("/reviews"));
    expect(reviewCalls).toHaveLength(4);
    expect(required<HTMLParagraphElement>("#rate-limit").textContent).toBe(rateLine(0));
  });

  it("shows the open pulls 状態未取得 with the list rate-limit error when no call is left for the closed list", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    document.body.innerHTML = PAGE;
    let forbidden = 0;
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = urlOf(input);
      if (url.includes("state=open")) return json(openPulls.slice(0, 4), 200, rateHeaders(0));
      forbidden += 1;
      return json({ message: "API rate limit exceeded" }, 403, rateHeaders(0));
    });
    vi.stubGlobal("fetch", fetchMock);

    await import("./main.ts");
    required<HTMLInputElement>("#repository").value = "ljharb/qs";
    required<HTMLFormElement>("#repo-form").dispatchEvent(
      new Event("submit", { bubbles: true, cancelable: true }),
    );
    await until(() => !refreshButton().disabled);

    expect(rowLabelsByNumber()).toEqual({
      1: "状態未取得",
      2: "状態未取得",
      3: "状態未取得",
      4: "状態未取得",
    });
    expect(messageText()).toBe(
      "GitHub API のレート制限に達しました。しばらく時間をおいてから再度お試しください。",
    );
    expect(required<HTMLParagraphElement>("#message").dataset.kind).toBe("rate_limit");
    expect(required<HTMLParagraphElement>("#rate-limit").textContent).toBe(rateLine(0));
    expect(summaryStatusLabels()).toEqual(["レビュー待ち", "要修正", "合格", "マージ済み", "状態未取得"]);
    expect(summaryStatusCounts()).toEqual(["未取得", "未取得", "未取得", "未取得", "4件"]);
    expect(summaryTotal()).toBe("合計 4件");
    const urls = fetchMock.mock.calls.map((call) => urlOf(call[0]));
    expect(urls.filter((url) => url.includes("state=closed") || url.includes("/reviews"))).toEqual([]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(forbidden).toBe(0);

    choose(required<HTMLSelectElement>("#filter-status"), "マージ済み");
    expect(document.querySelector(".pr-filter-empty")?.textContent).toBe("マージ済みは未取得です。");
    expect(summaryStatusCounts()).toEqual(["未取得", "未取得", "未取得", "未取得", "4件"]);
  });

  it("keeps the shown list, including merged rows, when a refresh has nothing left for the closed list", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    document.body.innerHTML = PAGE;
    const open = openPulls.slice(0, 4);
    const merged = mergedPulls.slice(0, 5);
    let refresh = false;
    let forbidden = 0;
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = urlOf(input);
      if (!refresh && url.includes("state=open")) return json(open, 200, rateHeaders(1));
      if (!refresh && url.includes("state=closed")) return json(merged, 200, rateHeaders(0));
      if (url.includes("state=open")) return json(open, 200, rateHeaders(0));
      forbidden += 1;
      return json({ message: "API rate limit exceeded" }, 403, rateHeaders(0));
    });
    vi.stubGlobal("fetch", fetchMock);

    await import("./main.ts");
    await show("ljharb/qs");
    expect(rowLabels().filter((label) => label === "マージ済み")).toHaveLength(5);
    expect(rowLabels().filter((label) => label === "状態未取得")).toHaveLength(4);
    expect(localStorage.getItem("team-dashboard:review-status:ljharb/qs")).toBe("{}");
    const rowsBefore = rowLabels();
    const callsBefore = fetchMock.mock.calls.length;

    refresh = true;
    refreshButton().click();
    await until(() => messageText().includes("レート制限") && !refreshButton().disabled);

    expect(rowLabels()).toEqual(rowsBefore);
    expect(summaryTotal()).toBe("合計 9件");
    expect(summaryStatusCounts()[summaryStatusLabels().indexOf("マージ済み")]).toBe("5件");
    expect(messageText()).toBe(
      "GitHub API のレート制限に達しました。しばらく時間をおいてから再度お試しください。",
    );
    expect(required<HTMLParagraphElement>("#message").dataset.kind).toBe("rate_limit");
    expect(required<HTMLParagraphElement>("#rate-limit").textContent).toBe(rateLine(0));
    expect(fetchMock.mock.calls.length - callsBefore).toBe(1);
    expect(forbidden).toBe(0);
  });

  it("keeps the rows and shows the failed response's rate limit, then clears it for another repository", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    document.body.innerHTML = PAGE;
    let remaining = 60;
    let openListLimited = false;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = urlOf(input);
        remaining -= 1;
        const headers = rateHeaders(remaining);
        if (url.includes("octocat/missing")) return json({ message: "Not Found" }, 404, headers);
        if (url.includes("/reviews")) return json([review("gus", "APPROVED")], 200, headers);
        if (url.includes("state=closed")) return json(mergedPulls, 200, headers);
        if (url.includes("state=open") && openListLimited) {
          return json({ message: "API rate limit exceeded" }, 403, rateHeaders(0));
        }
        if (url.includes("state=open")) return json(openPulls.slice(0, 2), 200, headers);
        throw new Error(`unexpected ${url}`);
      }),
    );

    await import("./main.ts");
    await show("ljharb/qs");
    expect(required<HTMLParagraphElement>("#rate-limit").textContent).toBe(rateLine(56));
    const rowsBefore = rowLabels();
    expect(rowsBefore).toHaveLength(12);

    openListLimited = true;
    refreshButton().click();
    await until(() => messageText().includes("レート制限"));
    expect(required<HTMLParagraphElement>("#rate-limit").textContent).toBe(rateLine(0));
    expect(rowLabels()).toEqual(rowsBefore);

    required<HTMLInputElement>("#repository").value = "octocat/missing";
    required<HTMLFormElement>("#repo-form").dispatchEvent(
      new Event("submit", { bubbles: true, cancelable: true }),
    );
    await until(() => messageText().includes("見つかりません"));
    expect(required<HTMLParagraphElement>("#rate-limit").textContent).toBe("");
    expect(required<HTMLParagraphElement>("#updated-at").textContent).toBe("");
  });

  it("reloads a small repository at 30 minutes and an unfinished one at the reset", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    document.body.innerHTML = PAGE;
    let resetSeconds = Math.floor((Date.now() + 50 * 60 * 1000) / 1000);
    const headers = (remaining: number) => ({
      "x-ratelimit-limit": "60",
      "x-ratelimit-remaining": String(remaining),
      "x-ratelimit-reset": String(resetSeconds),
    });
    let limited = false;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = urlOf(input);
        if (limited && url.includes("state=open")) {
          return json(
            Array.from({ length: 8 }, (_, index) => ({
              ...pull(index + 1, "ada", `Pull ${index + 1}`, false),
              updated_at: minute(index),
            })),
            200,
            headers(6),
          );
        }
        if (limited && url.includes("state=closed")) return json([], 200, headers(5));
        if (url.includes("/reviews")) return json([review("gus", "APPROVED")], 200, headers(40));
        if (url.includes("state=closed")) return json(mergedPulls, 200, headers(49));
        if (url.includes("state=open")) return json(openPulls.slice(0, 2), 200, headers(50));
        throw new Error(`unexpected ${url}`);
      }),
    );

    await import("./main.ts");
    await show("ljharb/qs");
    expect(rowLabels().every((label) => label !== "状態未取得")).toBe(true);
    const knownLoads = openListLoads();
    await vi.advanceTimersByTimeAsync(REFRESH_INTERVAL_MS - 1);
    expect(openListLoads()).toBe(knownLoads);
    await vi.advanceTimersByTimeAsync(1);
    await until(() => openListLoads() > knownLoads && !refreshButton().disabled);

    limited = true;
    resetSeconds = Math.floor((Date.now() + 50 * 60 * 1000) / 1000);
    required<HTMLInputElement>("#repository").value = "octocat/Hello-World";
    required<HTMLFormElement>("#repo-form").dispatchEvent(
      new Event("submit", { bubbles: true, cancelable: true }),
    );
    await until(() => summaryTotal() === "合計 8件");
    expect(rowLabels()).toContain("状態未取得");
    const unfinishedLoads = openListLoads();
    await vi.advanceTimersByTimeAsync(REFRESH_INTERVAL_MS);
    expect(openListLoads()).toBe(unfinishedLoads);
    await vi.advanceTimersByTimeAsync(20 * 60 * 1000);
    await until(() => openListLoads() > unfinishedLoads);
  });
});

function rowLabelsByNumber(): Record<string, string> {
  return Object.fromEntries(
    [...document.querySelectorAll<HTMLElement>(".pr-row")].map((row) => [
      row.dataset.number ?? "",
      row.querySelector(".pr-status-label")?.textContent ?? "",
    ]),
  );
}

function messageText(): string {
  return document.querySelector("#message")?.textContent ?? "";
}

function openListLoads(): number {
  const fetchMock = vi.mocked(fetch);
  return fetchMock.mock.calls.filter((call) => String(call[0]).includes("state=open")).length;
}

async function until(predicate: () => boolean): Promise<void> {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    if (predicate()) return;
    await vi.advanceTimersByTimeAsync(0);
  }
  throw new Error("condition was not met");
}

function refreshButton(): HTMLButtonElement {
  return required<HTMLButtonElement>("#refresh-now");
}

function choose(select: HTMLSelectElement, label: string): void {
  const option = [...select.options].find((item) => item.text === label);
  if (!option) throw new Error(`missing option ${label}`);
  select.value = option.value;
  select.dispatchEvent(new Event("change"));
}

function summaryTotal(): string {
  return document.querySelector(".pr-summary-total")?.textContent ?? "";
}

function summaryStatusLabels(): string[] {
  const group = document.querySelector(".pr-summary-group");
  if (!group) return [];
  return [...group.querySelectorAll(".pr-summary-label")].map((node) => node.textContent ?? "");
}

function summaryStatusCounts(): string[] {
  const group = document.querySelector(".pr-summary-group");
  if (!group) return [];
  return [...group.querySelectorAll(".pr-summary-count")].map((node) => node.textContent ?? "");
}

function rowLabels(): string[] {
  return [...document.querySelectorAll(".pr-status-label")].map((node) => node.textContent ?? "");
}

function required<T extends Element>(selector: string): T {
  const element = document.querySelector(selector);
  if (!element) throw new Error(`missing ${selector}`);
  return element as T;
}
