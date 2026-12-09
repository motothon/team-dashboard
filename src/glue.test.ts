// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { REFRESH_INTERVAL_MS } from "./autoRefresh.ts";

const PAGE = `
  <form id="repo-form">
    <input id="repository" />
    <button id="submit" type="submit">表示</button>
  </form>
  <p id="updated-at"></p>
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

function json(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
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
