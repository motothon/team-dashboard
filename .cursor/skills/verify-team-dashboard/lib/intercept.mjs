import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { clockSource } from "./clock.mjs";

const RATE_HEADERS = ["x-ratelimit-limit", "x-ratelimit-remaining", "x-ratelimit-reset"];

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-expose-headers": ["Link", ...RATE_HEADERS].join(", "),
  "access-control-allow-methods": "GET, OPTIONS",
  "access-control-allow-headers": "Accept, X-GitHub-Api-Version, Content-Type, x-verify-vt, x-verify-phase",
  "cache-control": "no-store",
};

/**
 * Intercept only api.github.com. OPTIONS is answered and left out of GET totals.
 * Real mode stores the first body and replays that URL afterwards.
 */
export async function attach(page, options) {
  const state = {
    phase: "setup",
    fixture: null,
    repository: null,
    errorStatus: null,
    remaining: null,
    limit: 60,
    reset: 0,
    limitStatus: 403,
    failAt: null,
    holdBurst: false,
    held: [],
    holdTimer: null,
    burstDone: false,
    seq: 0,
    failureDeliveredSeq: null,
    getIndex: 0,
    live: false,
    realCalls: 0,
    authorization: [],
    entries: [],
    bodies: new Map(),
  };
  const saved = new Map();
  if (options.realDir) mkdirSync(options.realDir, { recursive: true });
  await page.evaluateOnNewDocument(clockSource);
  await page.setRequestInterception(true);

  const log = (entry) => {
    state.entries.push(entry);
    options.onEntry?.(entry);
  };

  function rateHeaders(remaining) {
    return {
      "x-ratelimit-limit": String(state.limit),
      "x-ratelimit-remaining": String(remaining),
      "x-ratelimit-reset": String(state.reset),
    };
  }

  function noteFailure(status) {
    if ((status === 403 || status === 429) && state.failureDeliveredSeq == null) {
      state.failureDeliveredSeq = state.seq;
    }
  }

  async function releaseHeld() {
    if (state.burstDone) return;
    state.burstDone = true;
    if (state.holdTimer) clearTimeout(state.holdTimer);
    state.holdTimer = null;
    const burst = state.held.splice(0);
    if (burst.length === 0) return;
    const [first, ...rest] = burst;
    const failStatus = state.limitStatus === 429 ? 429 : 403;
    log(entryOf(first, failStatus));
    await first.request.respond(jsonResponse(failStatus, { message: "rate limit" }, rateHeaders(0)));
    noteFailure(failStatus);
    for (const item of rest) {
      const answered = answerMock(item.url);
      log(entryOf(item, answered.status));
      await item.request.respond(answered.response);
    }
    if (state.remaining != null) state.remaining = 0;
    state.burstSize = burst.length;
    for (const item of burst) item.resolve();
  }

  function entryOf(item, status) {
    return { url: item.url, method: "GET", vt: item.vt, phase: item.phase, src: "mock", status, seq: item.seq };
  }

  function answerMock(url) {
    if (state.remaining != null && state.remaining <= 0) {
      const status = state.limitStatus === 429 ? 429 : 403;
      return {
        status,
        response: jsonResponse(status, { message: "rate limit" }, rateHeaders(0)),
      };
    }
    const mocked = options.mock({ url, index: state.getIndex, state });
    const status = mocked.status;
    let extra = null;
    if (status === 200 && state.remaining != null) {
      state.remaining -= 1;
      extra = rateHeaders(state.remaining);
    } else if (status === 403 || status === 429) {
      extra = rateHeaders(0);
    }
    return {
      status,
      response: jsonResponse(status, mocked.body, extra, mocked.link),
    };
  }

  page.on("request", async (request) => {
    try {
      const url = request.url();
      if (!url.startsWith("https://api.github.com/")) {
        await request.continue();
        return;
      }
      const method = request.method();
      const headers = request.headers();
      const vt = Number(headers["x-verify-vt"] ?? "0");
      const phase = headers["x-verify-phase"] || state.phase;
      if (headers.authorization) state.authorization.push(url);

      if (method === "OPTIONS") {
        log({ url, method, vt, phase, src: "mock", status: 204, seq: 0 });
        await request.respond({ status: 204, headers: CORS, body: "" });
        return;
      }

      if (method !== "GET") {
        log({ url, method, vt, phase, src: "mock", status: 405, seq: 0 });
        await request.respond(jsonResponse(405, {}, null));
        return;
      }

      state.seq += 1;
      state.getIndex += 1;
      const seq = state.seq;
      const index = state.getIndex;

      if (state.errorStatus) {
        const status = state.errorStatus;
        const extra = status === 403 || status === 429 ? rateHeaders(0) : null;
        log({ url, method, vt, phase, src: "mock", status, seq });
        await request.respond(jsonResponse(status, { message: "error" }, extra));
        noteFailure(status);
        return;
      }

      if (state.holdBurst && !state.burstDone && url.includes("/reviews")) {
        await new Promise((resolve) => {
          state.held.push({ request, seq, url, vt, phase, resolve });
          if (!state.holdTimer) state.holdTimer = setTimeout(() => { void releaseHeld(); }, 150);
        });
        return;
      }

      if (state.live && isRealRepo(url, options.realRepos)) {
        const hit = saved.get(url);
        if (hit) {
          log({ url, method, vt, phase, src: "replay", status: hit.status, seq, ...rateFields(hit) });
          await request.respond(storedResponse(hit));
          noteFailure(hit.status);
          return;
        }
        const fetched = await fetchReal(url);
        saved.set(url, fetched);
        state.bodies.set(url, fetched);
        writeReal(options.realDir, url, fetched);
        state.realCalls += 1;
        log({ url, method, vt, phase, src: "real", status: fetched.status, seq, ...rateFields(fetched) });
        await request.respond(storedResponse(fetched));
        noteFailure(fetched.status);
        return;
      }

      if (state.failAt != null && index === state.failAt) {
        const status = state.limitStatus === 429 ? 429 : 403;
        if (state.remaining != null) state.remaining = 0;
        log({ url, method, vt, phase, src: "mock", status, seq });
        await request.respond(jsonResponse(status, { message: "rate limit" }, rateHeaders(0)));
        noteFailure(status);
        return;
      }

      const answered = answerMock(url);
      log({ url, method, vt, phase, src: "mock", status: answered.status, seq });
      await request.respond(answered.response);
      noteFailure(answered.status);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      try {
        await request.respond(jsonResponse(500, { message }, null));
      } catch {
        // The page may already have gone away.
      }
    }
  });

  return {
    state,
    setPhase(phase) {
      state.phase = phase;
    },
    begin(phase, fields = {}) {
      if (state.holdTimer) clearTimeout(state.holdTimer);
      state.phase = phase;
      state.fixture = fields.fixture ?? state.fixture;
      state.repository = fields.repository ?? null;
      state.errorStatus = fields.errorStatus ?? null;
      state.remaining = fields.remaining ?? null;
      state.limit = fields.limit ?? 60;
      state.reset = fields.reset ?? resetSeconds(options.resetInSeconds ?? 7200);
      state.limitStatus = fields.limitStatus ?? 403;
      state.failAt = fields.failAt ?? null;
      state.holdBurst = fields.holdBurst === true;
      state.held = [];
      state.holdTimer = null;
      state.burstDone = false;
      state.burstSize = 0;
      state.failureDeliveredSeq = null;
      state.live = fields.live === true;
      state.getIndex = 0;
    },
    gets(phase) {
      return state.entries.filter((entry) => entry.method === "GET" && (!phase || entry.phase === phase)).length;
    },
    getsAfterFailure(phase) {
      if (state.failureDeliveredSeq == null) return null;
      return state.entries.filter((entry) =>
        entry.method === "GET" && entry.phase === phase && entry.seq > state.failureDeliveredSeq
      ).length;
    },
    failureSeen(phase) {
      return state.entries.some((entry) =>
        entry.phase === phase && (entry.status === 403 || entry.status === 429)
      );
    },
  };
}

function resetSeconds(ahead) {
  return Math.floor(Date.now() / 1000) + ahead;
}

function rateFields(fetched) {
  return {
    limit: fetched.limit ?? null,
    remaining: fetched.remaining ?? null,
    reset: fetched.reset ?? null,
  };
}

function isRealRepo(url, repos) {
  return repos.some((repository) => url.startsWith(`https://api.github.com/repos/${repository}/`));
}

async function fetchReal(url) {
  const response = await fetch(url, {
    headers: {
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "verify-team-dashboard",
    },
  });
  const body = await response.text();
  return {
    status: response.status,
    body,
    link: response.headers.get("link"),
    limit: response.headers.get("x-ratelimit-limit"),
    remaining: response.headers.get("x-ratelimit-remaining"),
    reset: response.headers.get("x-ratelimit-reset"),
  };
}

function writeReal(dir, url, fetched) {
  if (!dir) return;
  const name = createHash("sha256").update(url).digest("hex").slice(0, 24);
  writeFileSync(path.join(dir, `${name}.json`), JSON.stringify({ url, ...fetched }));
}

function storedResponse(fetched) {
  const headers = {
    ...CORS,
    "content-type": "application/json",
  };
  if (fetched.link) headers.link = fetched.link;
  if (fetched.limit != null) headers["x-ratelimit-limit"] = String(fetched.limit);
  if (fetched.remaining != null) headers["x-ratelimit-remaining"] = String(fetched.remaining);
  if (fetched.reset != null) headers["x-ratelimit-reset"] = String(fetched.reset);
  if (fetched.status === 403 && headers["x-ratelimit-remaining"] == null) {
    headers["x-ratelimit-remaining"] = "0";
  }
  return { status: fetched.status, headers, body: fetched.body };
}

function jsonResponse(status, body, extra, link) {
  const headers = {
    ...CORS,
    "content-type": "application/json",
    ...extra,
  };
  if (link) headers.link = link;
  return { status, headers, body: JSON.stringify(body) };
}
