import { afterEach, describe, expect, it, vi } from "vitest";
import { GitHubRequestError } from "./github.ts";
import {
  AUTOMATIC_REQUEST_BUDGET,
  createAutoRefresh,
  decideRefresh,
  estimateRequestsPerLoad,
  formatLocalTimestamp,
  REFRESH_INTERVAL_MS,
  refreshDelayMs,
  refreshIntervalMs,
  type RefreshOutcome,
} from "./autoRefresh.ts";

describe("decideRefresh", () => {
  const previous = { repository: "octocat/Hello-World", items: ["kept"] };

  it("replaces the list and moves the timestamp after a successful fetch", () => {
    const items = ["next"];
    const decision = decideRefresh({
      previous,
      repository: previous.repository,
      result: { ok: true, items },
    });

    expect(decision).toEqual({
      items,
      replaceList: true,
      updateTimestamp: true,
      outcome: "ok",
    });
  });

  it("keeps the previous list when the same repository fails", () => {
    const decision = decideRefresh({
      previous,
      repository: previous.repository,
      result: { ok: false, error: new GitHubRequestError("unavailable", 500) },
    });

    expect(decision.outcome).toBe("error");
    expect(decision.replaceList).toBe(false);
    expect(decision.updateTimestamp).toBe(false);
    expect(decision.items).toBe(previous.items);
  });

  it("treats HTTP 403 and 429 as a rate limit and still keeps the list", () => {
    for (const status of [403, 429]) {
      const decision = decideRefresh({
        previous,
        repository: previous.repository,
        result: { ok: false, error: new GitHubRequestError("rate_limit", status) },
      });
      expect(decision.outcome).toBe("rate_limit");
      expect(decision.replaceList).toBe(false);
      expect(decision.updateTimestamp).toBe(false);
    }
  });

  it("clears the list when the first load or a different repository fails", () => {
    const error = new Error("offline");
    expect(
      decideRefresh({
        previous: null,
        repository: "octocat/Hello-World",
        result: { ok: false, error },
      }),
    ).toMatchObject({ items: [], replaceList: true, updateTimestamp: false, outcome: "error" });

    expect(
      decideRefresh({
        previous,
        repository: "octocat/Other",
        result: { ok: false, error: new GitHubRequestError("not_found", 404) },
      }),
    ).toMatchObject({ items: [], replaceList: true, updateTimestamp: false, outcome: "error" });
  });
});

describe("formatLocalTimestamp", () => {
  it("formats the browser local time", () => {
    expect(formatLocalTimestamp(new Date(2026, 0, 2, 3, 4, 5))).toBe("2026-01-02 03:04:05");
  });
});

describe("estimateRequestsPerLoad", () => {
  it("keeps the 30 minute floor when the open list is small", () => {
    expect(estimateRequestsPerLoad(0)).toBe(1 + 2 + 0);
    expect(estimateRequestsPerLoad(15)).toBe(1 + 2 + 15);
    expect(refreshIntervalMs(0)).toBe(REFRESH_INTERVAL_MS);
    expect(refreshIntervalMs(15)).toBe(REFRESH_INTERVAL_MS);
  });

  it("stretches the interval from the estimate when the open list is large", () => {
    const openCount = 50;
    const estimated = estimateRequestsPerLoad(openCount);
    expect(estimated).toBe(1 + 2 + openCount);
    const stretched = (estimated * 60 * 60 * 1000) / AUTOMATIC_REQUEST_BUDGET;
    expect(stretched).toBeGreaterThan(REFRESH_INTERVAL_MS);
    expect(refreshIntervalMs(openCount)).toBe(stretched);
  });

  it("counts a new open-list page at 101 pull requests", () => {
    expect(estimateRequestsPerLoad(100)).toBe(1 + 2 + 100);
    expect(estimateRequestsPerLoad(101)).toBe(2 + 2 + 101);
    expect(refreshIntervalMs(100)).toBe((103 * 60 * 60 * 1000) / AUTOMATIC_REQUEST_BUDGET);
    expect(refreshIntervalMs(101)).toBe((105 * 60 * 60 * 1000) / AUTOMATIC_REQUEST_BUDGET);
    expect(refreshIntervalMs(101)).toBeGreaterThan(refreshIntervalMs(100));
  });
});

describe("refreshDelayMs", () => {
  it("waits out the reset while statuses are unfetched, and 30 minutes when the load is complete", () => {
    const now = 1_700_000_000_000;
    expect(
      refreshDelayMs({
        requestCount: 4,
        hasUnfetched: false,
        resetAtMs: now + 50 * 60 * 1000,
        nowMs: now,
      }),
    ).toBe(REFRESH_INTERVAL_MS);
    expect(
      refreshDelayMs({
        requestCount: 40,
        hasUnfetched: true,
        resetAtMs: now + 50 * 60 * 1000,
        nowMs: now,
      }),
    ).toBe(50 * 60 * 1000);
    expect(
      refreshDelayMs({
        requestCount: 40,
        hasUnfetched: true,
        resetAtMs: now + 10 * 60 * 1000,
        nowMs: now,
      }),
    ).toBe(REFRESH_INTERVAL_MS);
  });
});

describe("createAutoRefresh", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  function harness(load: () => Promise<RefreshOutcome>) {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    let hidden = false;
    const listeners = new Set<() => void>();
    const auto = createAutoRefresh({
      load,
      intervalMs: 1_000,
      rateLimitWaitMs: 5_000,
      isHidden: () => hidden,
      onVisibilityChange(listener) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    });

    return {
      auto,
      setHidden(value: boolean) {
        hidden = value;
        for (const listener of listeners) listener();
      },
    };
  }

  it("reloads on the interval and again after a failed attempt", async () => {
    const load = vi.fn<() => Promise<RefreshOutcome>>();
    load.mockResolvedValueOnce("ok");
    load.mockRejectedValueOnce(new Error("offline"));
    load.mockResolvedValue("ok");
    const { auto } = harness(load);

    auto.start();
    await auto.refreshNow();
    expect(load).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(999);
    expect(load).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(load).toHaveBeenCalledTimes(2);

    await vi.advanceTimersByTimeAsync(1_000);
    expect(load).toHaveBeenCalledTimes(3);
  });

  it("waits out a rate limit instead of retrying on the normal interval", async () => {
    const load = vi.fn<() => Promise<RefreshOutcome>>().mockResolvedValue("rate_limit");
    const { auto } = harness(load);

    auto.start();
    await auto.refreshNow();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(load).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(4_000);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("lets a manual refresh run during the rate-limit wait and then resumes the interval", async () => {
    const load = vi.fn<() => Promise<RefreshOutcome>>();
    load.mockResolvedValueOnce("rate_limit");
    load.mockResolvedValue("ok");
    const { auto } = harness(load);

    auto.start();
    await auto.refreshNow();
    await vi.advanceTimersByTimeAsync(500);
    await auto.refreshNow();
    expect(load).toHaveBeenCalledTimes(2);

    await vi.advanceTimersByTimeAsync(999);
    expect(load).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(load).toHaveBeenCalledTimes(3);
  });

  it("does not start a second fetch while one is running", async () => {
    let release: (outcome: RefreshOutcome) => void = () => {};
    const load = vi.fn(
      () =>
        new Promise<RefreshOutcome>((resolve) => {
          release = resolve;
        }),
    );
    const { auto } = harness(load);

    auto.start();
    const first = auto.refreshNow();
    const second = auto.refreshNow();
    expect(load).toHaveBeenCalledTimes(1);
    release("ok");
    await first;
    await second;
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("does not fetch while the tab is hidden, then catches up once", async () => {
    const load = vi.fn<() => Promise<RefreshOutcome>>().mockResolvedValue("ok");
    const { auto, setHidden } = harness(load);

    auto.start();
    await auto.refreshNow();
    setHidden(true);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(load).toHaveBeenCalledTimes(1);

    setHidden(false);
    expect(load).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(load).toHaveBeenCalledTimes(3);
  });

  it("keeps the remaining delay when the tab returns before the interval elapses", async () => {
    const load = vi.fn<() => Promise<RefreshOutcome>>().mockResolvedValue("ok");
    const { auto, setHidden } = harness(load);

    auto.start();
    await auto.refreshNow();
    setHidden(true);
    await vi.advanceTimersByTimeAsync(400);
    setHidden(false);
    expect(load).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(599);
    expect(load).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("schedules the next reload at the stretched interval for that open count", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    const openCount = 100;
    const interval = refreshIntervalMs(openCount);
    expect(interval).toBeGreaterThan(REFRESH_INTERVAL_MS);
    const load = vi.fn(async () => ({ outcome: "ok" as const, openCount }));
    const auto = createAutoRefresh({ load, isHidden: () => false });

    auto.start();
    await auto.refreshNow();
    expect(load).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(REFRESH_INTERVAL_MS);
    expect(load).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(interval - REFRESH_INTERVAL_MS - 1);
    expect(load).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("does not fire a reload after stop", async () => {
    const load = vi.fn<() => Promise<RefreshOutcome>>().mockResolvedValue("ok");
    const { auto } = harness(load);

    auto.start();
    await auto.refreshNow();
    auto.stop();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(load).toHaveBeenCalledTimes(1);
    await auto.refreshNow();
    expect(load).toHaveBeenCalledTimes(1);
  });
});
