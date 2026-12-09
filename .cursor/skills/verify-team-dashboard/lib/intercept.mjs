import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { clockSource } from "./clock.mjs";

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-expose-headers": "Link",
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
    forbidFrom: null,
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
        log({ url, method, vt, phase, src: "mock", status: 204 });
        await request.respond({ status: 204, headers: CORS, body: "" });
        return;
      }

      if (method !== "GET") {
        log({ url, method, vt, phase, src: "mock", status: 405 });
        await request.respond({ status: 405, headers: { ...CORS, "content-type": "application/json" }, body: "{}" });
        return;
      }

      state.getIndex += 1;
      const index = state.getIndex;
      if (state.errorStatus) {
        const status = state.errorStatus;
        log({ url, method, vt, phase, src: "mock", status });
        await request.respond(jsonResponse(status, { message: "error" }, status === 403 || status === 429));
        return;
      }
      if (state.forbidFrom != null && index >= state.forbidFrom) {
        log({ url, method, vt, phase, src: "mock", status: 403 });
        await request.respond(jsonResponse(403, { message: "rate limit" }, true));
        return;
      }

      if (state.live && isRealRepo(url, options.realRepos)) {
        const hit = saved.get(url);
        if (hit) {
          log({ url, method, vt, phase, src: "replay", status: hit.status });
          await request.respond(storedResponse(hit));
          return;
        }
        const fetched = await fetchReal(url);
        saved.set(url, fetched);
        state.bodies.set(url, fetched);
        writeReal(options.realDir, url, fetched);
        state.realCalls += 1;
        log({ url, method, vt, phase, src: "real", status: fetched.status });
        await request.respond(storedResponse(fetched));
        return;
      }

      const mocked = options.mock({ url, index, state });
      log({ url, method, vt, phase, src: "mock", status: mocked.status });
      await request.respond(jsonResponse(mocked.status, mocked.body, mocked.status === 403, mocked.link));
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      try {
        await request.respond(jsonResponse(500, { message }, false));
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
      state.phase = phase;
      state.fixture = fields.fixture ?? state.fixture;
      state.repository = fields.repository ?? null;
      state.errorStatus = fields.errorStatus ?? null;
      state.forbidFrom = fields.forbidFrom ?? null;
      state.live = fields.live === true;
      state.getIndex = 0;
    },
    gets(phase) {
      return state.entries.filter((entry) => entry.method === "GET" && (!phase || entry.phase === phase)).length;
    },
    afterFirst403(phase) {
      const gets = state.entries.filter((entry) => entry.method === "GET" && entry.phase === phase);
      const index = gets.findIndex((entry) => entry.status === 403 || entry.status === 429);
      if (index < 0) return 0;
      return gets.length - index - 1;
    },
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
  if (fetched.status === 403) headers["x-ratelimit-remaining"] = "0";
  return { status: fetched.status, headers, body: fetched.body };
}

function jsonResponse(status, body, rateLimit, link) {
  const headers = {
    ...CORS,
    "content-type": "application/json",
  };
  if (link) headers.link = link;
  if (rateLimit) headers["x-ratelimit-remaining"] = "0";
  return { status, headers, body: JSON.stringify(body) };
}
