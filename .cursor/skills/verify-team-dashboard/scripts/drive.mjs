#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import puppeteer from "puppeteer-core";
import {
  STATUS_LABELS,
  authorLabel,
  check,
  chooseRealTargets,
  classifyReviewStatus,
  delayFromObservation,
  exitCode,
  intervalCountingMerged,
  intervalFromGets,
  judgeC04,
  judgeC06,
  judgeC11,
  judgeC13,
  judgeC14,
  judgeC15,
  judgeC21,
  judgeRows,
  summarize,
  verdictOf,
} from "../lib/checks.mjs";
import { attach } from "../lib/intercept.mjs";
import { emptyFixture, parsePullUrl, responseFor, screenFixture, volumeFixture } from "../lib/fixtures.mjs";

const skillRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const policy = JSON.parse(readFileSync(path.join(skillRoot, "lib", "policy.json"), "utf8"));
const args = parseArgs(process.argv.slice(2));
const root = args.root;
const out = args.out;
const suite = args.suite ?? "all";
const realMode = args.real ?? "auto";
const checks = [];
const commands = [];
const calls = {
  qs: { perDisplay: null, hour: null, afterFirst403: null },
  "team-dashboard": { perDisplay: null, hour: null, afterFirst403: null },
  express: { perDisplay: null, hour: null, afterFirst403: null },
};
const measured = [];
const current = { fixture: null, repository: null };
let testCount = null;
let net;
let page;
let browser;

mkdirSync(path.join(out, "screens"), { recursive: true });
const requestLog = path.join(out, "requests.jsonl");
const timerLog = path.join(out, "timers.jsonl");
const staticLog = path.join(out, "static.log");
writeFileSync(requestLog, "");
writeFileSync(timerLog, "");
writeFileSync(staticLog, "");

const doctor = JSON.parse(readFileSync(path.join(out, "doctor.json"), "utf8"));
const remainingBefore = doctor.rateLimit?.remaining ?? null;

try {
  if (want("static")) runStatic();
  if (want("screen") || want("mock") || want("real")) await runBrowser();
  pushCallChecks();
  if (net?.state.authorization.length) {
    checks.push(check("C13", "fail", {
      expected: "Authorization ヘッダなし",
      actual: net.state.authorization,
      note: "トークン付きリクエストが出た",
    }));
  }
} catch (error) {
  checks.push(check("C01", "fail", {
    expected: "drive が最後まで実行される",
    actual: error instanceof Error ? error.stack ?? error.message : String(error),
  }));
} finally {
  if (browser) await browser.close().catch(() => {});
}

const rateAfter = await readRateLimit();
const verdict = verdictOf(checks);
const summary = {
  sha: args.sha,
  dirty: args.dirty === "1",
  startedAt: args.startedAt,
  commands,
  rateLimit: {
    before: doctor.rateLimit ?? null,
    after: rateAfter,
    realCalls: net?.state.realCalls ?? 0,
    mode: realMode,
  },
  checks,
  counts: { tests: testCount },
  calls,
  verdict,
};
writeFileSync(path.join(out, "summary.json"), `${JSON.stringify(summary, null, 2)}\n`);
process.exit(exitCode(verdict));

function want(name) {
  return suite === "all" || suite === name;
}

function runStatic() {
  const typecheck = command("npm run typecheck");
  checks.push(check("C01", typecheck.status === 0 ? "pass" : "fail", {
    expected: "exit 0",
    actual: typecheck.status,
    evidence: "static.log",
  }));

  const test = command("npm test");
  testCount = parseTestCount(`${test.stdout}\n${test.stderr}`);
  checks.push(check("C02", test.status === 0 ? "pass" : "fail", {
    expected: "exit 0",
    actual: { status: test.status, tests: testCount },
    evidence: "static.log",
  }));

  const build = command("npm run build");
  const html = existsSync(path.join(root, "dist", "index.html"));
  checks.push(check("C03", build.status === 0 && html ? "pass" : "fail", {
    expected: "exit 0 かつ dist/index.html",
    actual: { status: build.status, distIndex: html },
    evidence: "static.log",
  }));

  checks.push(judgeStructure());
}

function command(line) {
  const result = spawnSync(line, { cwd: root, shell: true, encoding: "utf8" });
  appendFileSync(staticLog, `$ ${line}\n${result.stdout ?? ""}\n${result.stderr ?? ""}\n`);
  commands.push({ command: line, status: result.status });
  return result;
}

function parseTestCount(text) {
  const match = /Tests\s+(\d+)\s+passed/.exec(text);
  return match ? Number(match[1]) : null;
}

function judgeStructure() {
  const typeLines = rgLines("export type PullRequest =");
  const fetchLines = rgLines("fetch\\(");
  const defLines = rgLines("function renderPullRequestList");
  const callLines = rgLines("renderPullRequestList\\(", ["-g", "!*.test.ts"]).filter((line) => !line.includes("function renderPullRequestList"));
  const typeOk = typeLines.length === 1 && typeLines[0].startsWith("src/types.ts:");
  const fetchOk = fetchLines.length === 1 && fetchLines[0].startsWith("src/github.ts:");
  const defOk = defLines.length === 1 && defLines[0].startsWith("src/render.ts:");
  const callOk = callLines.length > 0 && callLines.every((line) => line.startsWith("src/main.ts:"));
  return check("C25", typeOk && fetchOk && defOk && callOk ? "pass" : "fail", {
    expected: "PullRequest は src/types.ts、fetch( は src/github.ts、renderPullRequestList の定義は src/render.ts、呼び出しは src/main.ts",
    actual: { typeLines, fetchLines, defLines, callLines },
    evidence: "rg",
  });
}

function rgLines(pattern, extra = []) {
  const result = spawnSync("rg", ["-n", pattern, "src", ...extra], { cwd: root, encoding: "utf8" });
  return (result.stdout ?? "").split("\n").filter(Boolean);
}

async function runBrowser() {
  browser = await puppeteer.launch({
    executablePath: process.env.CHROME_PATH || "/usr/bin/google-chrome",
    headless: true,
    args: ["--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu"],
  });
  page = await browser.newPage();
  page.setDefaultTimeout(30_000);
  await page.setViewport({ width: 1280, height: 800 });
  const realDir = path.join(out, "real-responses");
  net = await attach(page, {
    realDir,
    realRepos: [policy.repos.qs, policy.repos["team-dashboard"]],
    resetInSeconds: policy.resetInSeconds,
    onEntry(entry) {
      appendFileSync(requestLog, `${JSON.stringify(entry)}\n`);
    },
    mock({ url }) {
      const parsed = parsePullUrl(url);
      if (!parsed || parsed.repository !== current.repository) return { status: 404, body: { message: "not found" } };
      return responseFor(current.fixture, current.repository, url) ?? { status: 404, body: [] };
    },
  });
  if (want("real")) await runReal();
  if (want("screen")) await runScreen();
  if (want("mock")) await runMock();
}

async function runScreen() {
  const fixture = screenFixture();
  await show("C04", fixture, policy.repos.screen);
  const dom = await readDom();
  const evidence = await shot("C04-statuses.png");
  checks.push(judgeC04({ ...dom, labels: dom.labels, evidence }));
  const mismatches = judgeRows(dom.rows, expectedMap(fixture));
  checks.push(check("C07", mismatches.length === 0 ? "pass" : "fail", {
    expected: "画面の全行が独立した判定器と一致",
    actual: mismatches.length === 0 ? dom.rowCount : mismatches,
    evidence,
  }));

  const getsAtFilter = net.gets("C04");
  await page.select("#filter-status", "changes_requested");
  await page.select("#filter-status", "*");
  await page.select("#filter-author", "user:bea");
  await page.select("#filter-status", "changes_requested");
  const combined = await readDom();
  await page.select("#filter-status", "*");
  await page.select("#filter-author", "*");
  const reset = await readDom();
  const filterEvidence = await shot("C05-filters.png");
  const filterOk = net.gets("C04") === getsAtFilter && combined.rowCount === 1 && reset.rowCount === fixture.rows.length;
  checks.push(check("C05", filterOk ? "pass" : "fail", {
    expected: "状態・作成者・組み合わせ・すべて。絞り込みの間の GET は増えない",
    actual: { getsBefore: getsAtFilter, getsAfter: net.gets("C04"), combined: combined.rowCount, reset: reset.rowCount },
    evidence: filterEvidence,
  }));

  await page.select("#filter-status", "approved");
  await page.select("#filter-author", "user:cara");
  const empty = await readDom();
  const emptyEvidence = await shot("C06-filter-empty.png");
  checks.push(judgeC06({
    ...empty,
    expectedTotal: `合計 ${fixture.rows.length}件`,
    evidence: emptyEvidence,
  }));
  await page.select("#filter-status", "*");
  await page.select("#filter-author", "*");

  const row2 = (await readDom()).rows.find((row) => row.number === "2");
  const row3 = (await readDom()).rows.find((row) => row.number === "3");
  const c22 = row2?.status === "approved" && row3?.status === "changes_requested";
  checks.push(check("C22", c22 ? "pass" : "fail", {
    expected: "承認のあとのコメントは合格、要修正のあとのコメントは要修正",
    actual: { "2": row2?.status ?? null, "3": row3?.status ?? null },
    evidence: await shot("C22-comments.png"),
  }));

  await runManualRefresh(fixture);
  await runVisibility(fixture);
}

async function runManualRefresh(fixture) {
  await phase("C24", { fixture, repository: policy.repos.screen });
  const before = await readDom();
  const beforeTimer = (await pending())[0];
  await setOffset(2000);
  await page.click("#refresh-now");
  await settle();
  const after = await readDom();
  const afterTimer = (await pending())[0];
  const ok = before.updatedAt !== after.updatedAt
    && before.updatedAt.startsWith("最終更新:")
    && afterTimer
    && afterTimer.fireAt !== beforeTimer?.fireAt
    && afterTimer.delay === fixture.intervalMs;
  checks.push(check("C24", ok ? "pass" : "fail", {
    expected: "最終更新が進み、次の更新が予約し直される",
    actual: { before: before.updatedAt, after: after.updatedAt, beforeTimer, afterTimer },
    evidence: await shot("C24-refresh.png"),
  }));
}

async function runVisibility(fixture) {
  await phase("C23", { fixture, repository: policy.repos.screen });
  const before = net.gets("C23");
  const listBefore = listGets("C23");
  await page.evaluate(() => window.__setVis("hidden"));
  const hiddenPending = await pending();
  await setOffset(fixture.intervalMs + 2000);
  const mid = net.gets("C23");
  const listMid = listGets("C23");
  const stillHidden = await pending();
  await page.evaluate(() => window.__setVis("visible"));
  await settle();
  const listAfter = listGets("C23");
  const listDisplay = fixture.openPages + fixture.closedPages;
  const ok = hiddenPending.length === 0
    && stillHidden.length === 0
    && mid === before
    && listMid === listBefore
    && listAfter - listMid === listDisplay;
  checks.push(check("C23", ok ? "pass" : "fail", {
    expected: "非表示の間は予約も GET も 0。戻したときは一覧の GET が 1 回分",
    actual: {
      hiddenPending: hiddenPending.length,
      stillHidden: stillHidden.length,
      before,
      mid,
      listBefore,
      listMid,
      listAfter,
      listDisplay,
    },
    evidence: await shot("C23-visibility.png"),
  }));
}

async function runMock() {
  const intervals = [];
  for (const open of [15, 48, 50, 101]) {
    const fixture = volumeFixture({ seed: policy.fixtureSeed, open, merged: 2 });
    intervals.push(await proveInterval(`C12-${open}`, fixture, policy.repos.express));
  }

  const express = volumeFixture({ seed: policy.fixtureSeed, open: 152, merged: 10 });
  await show("C10", express, policy.repos.express);
  const perDisplay = net.gets("C10");
  const dom = await readDom();
  const evidence = await shot("C10-express.png");
  const summaryOk = summaryMatches(dom, express.rows) && dom.rowCount === 162;
  const rowOk = judgeRows(dom.rows, expectedMap(express)).length === 0;
  checks.push(check("C10", summaryOk && rowOk ? "pass" : "fail", {
    expected: "162行と合成データの集計",
    actual: { rowCount: dom.rowCount, summaryTotal: dom.summaryTotal, summaryOk, rowOk },
    evidence,
  }));
  const delay = (await pending())[0]?.delay ?? null;
  checks.push(judgeC11({
    actual: delay,
    expected: intervalFromGets(perDisplay),
    forbidden: intervalCountingMerged(152, 10),
  }));
  intervals.push(await proveInterval("C12-152", express, policy.repos.express, {
    reuse: true,
    displayGets: perDisplay,
  }));
  const c12ok = intervals.every((item) => item.ok);
  checks.push(check("C12", c12ok ? "pass" : "fail", {
    expected: "max(1800000, その表示の GET * 3600000 / 50)",
    actual: Object.fromEntries(intervals.map((item) => [item.open, item])),
    evidence: "screens/C12-152.png",
    note: "期限の 1ms 前は更新せず、期限ちょうどで更新する",
  }));

  const capped = await measureCappedExpress(express);
  calls.express = capped;
  measured.push({
    name: "express",
    perDisplay: capped.perDisplay,
    remaining: policy.expressRemaining,
    openPages: capped.openPages,
    closedPages: capped.closedPages,
    openCount: express.openCount,
  });
  checks.push(await runLimitProbes(express));
  await shot("C14-after-403.png");

  await runInitialRateLimit(403);
  await runInitialRateLimit(429);
  const rateLimits = checks.filter((item) => item.id === "C16-part");
  checks.splice(0, checks.length, ...checks.filter((item) => item.id !== "C16-part"));
  checks.push(check("C16", rateLimits.every((item) => item.result === "pass") ? "pass" : "fail", {
    expected: "403 と 429 で rate_limit。一覧なし。filters は hidden。次は 3600000ms",
    actual: rateLimits.map((item) => item.actual),
    evidence: "screens/C16-403.png",
  }));

  await runStatusError("C17", 500, "unavailable");
  await runStatusError("C18", 404, "not_found");
  await runInvalid();
  await runEmpty();
  await runReloadErrors();
}

async function proveInterval(phaseName, fixture, repository, options = {}) {
  if (!options.reuse) await show(phaseName, fixture, repository);
  else await phase(phaseName, { fixture, repository });
  const timer = (await pending())[0];
  const start = await page.evaluate(() => window.__clockStart);
  const offset = timer.fireAt - start;
  const updated = (await readDom()).updatedAt;
  const getsBefore = options.reuse ? options.displayGets : net.gets(phaseName);
  const phaseGets = net.gets(phaseName);
  const expected = intervalFromGets(getsBefore);
  await setOffset(offset - 1);
  const midGets = net.gets(phaseName);
  const midUpdated = (await readDom()).updatedAt;
  await page.evaluate(() => window.__fireNext());
  await settle();
  const after = await readDom();
  const mergedLeft = after.rows.filter((row) => row.status === "merged").length;
  const ok = timer.delay === expected
    && midGets === phaseGets
    && midUpdated === updated
    && net.gets(phaseName) > phaseGets
    && after.summaryPresent
    && after.filtersHidden === false
    && mergedLeft === fixture.mergedCount
    && after.rows.length === fixture.rows.length;
  if (fixture.openCount === 152) await shot("C12-152.png");
  return { open: fixture.openCount, ok, delay: timer.delay, expected, gets: getsBefore, mergedLeft };
}

async function measureCappedExpress(express) {
  const phaseName = "C15-express";
  await show(phaseName, express, policy.repos.express, { remaining: policy.expressRemaining });
  const perDisplay = net.gets(phaseName);
  await advanceBy(3_600_000);
  const hour = net.gets(phaseName);
  return {
    perDisplay,
    hour,
    openPages: countKind(phaseName, "open"),
    closedPages: countKind(phaseName, "closed"),
    openCount: express.openCount,
    remaining: policy.expressRemaining,
  };
}

async function runLimitProbes(express) {
  const scenarios = [];
  const probes = [
    { remaining: 60, limitStatus: 403, holdBurst: true },
    { remaining: 60, limitStatus: 429, holdBurst: true },
    { remaining: 5, limitStatus: 403, failAt: 3 },
    { remaining: 5, limitStatus: 429, failAt: 3 },
  ];
  for (const probe of probes) {
    const phaseName = `C14-${probe.limitStatus}-${probe.remaining}`;
    await show(phaseName, express, policy.repos.express, probe);
    scenarios.push({
      name: `${probe.limitStatus}/N=${probe.remaining}`,
      remaining: probe.remaining,
      gets: net.gets(phaseName),
      getsAfter: net.getsAfterFailure(phaseName),
      failureSeen: net.failureSeen(phaseName),
      burst: net.state.burstSize ?? 0,
    });
  }
  return judgeC14({ scenarios });
}

async function runInitialRateLimit(status) {
  const fixture = screenFixture();
  await show(`C16-${status}`, fixture, policy.repos.screen, { errorStatus: status });
  const dom = await readDom();
  const delay = (await pending())[0]?.delay ?? null;
  const ok = dom.kind === "rate_limit" && dom.rowCount === 0 && dom.filtersHidden === true && !dom.summaryPresent && delay === policy.rateLimitBackoffMs;
  const evidence = await shot(`C16-${status}.png`);
  checks.push(check("C16-part", ok ? "pass" : "fail", {
    expected: status,
    actual: { status, kind: dom.kind, rowCount: dom.rowCount, filtersHidden: dom.filtersHidden, summaryPresent: dom.summaryPresent, delay },
    evidence,
  }));
}

async function runStatusError(id, status, kind) {
  const fixture = screenFixture();
  await show(id, fixture, policy.repos.screen, { errorStatus: status });
  const dom = await readDom();
  const ok = dom.kind === kind && dom.rowCount === 0 && dom.message.length > 0;
  checks.push(check(id, ok ? "pass" : "fail", {
    expected: kind,
    actual: { kind: dom.kind, message: dom.message, rowCount: dom.rowCount },
    evidence: await shot(`${id}.png`),
  }));
}

async function runInvalid() {
  const fixture = screenFixture();
  await fresh();
  await phase("C19", { fixture, repository: policy.repos.screen });
  await page.$eval("#repository", (element) => { element.value = "not a repo"; });
  await page.click("#submit");
  await settle();
  const dom = await readDom();
  const ok = dom.kind === "invalid_repository" && net.gets("C19") === 0;
  checks.push(check("C19", ok ? "pass" : "fail", {
    expected: "invalid_repository かつ GET 0",
    actual: { kind: dom.kind, gets: net.gets("C19"), message: dom.message },
    evidence: await shot("C19-invalid.png"),
  }));
}

async function runEmpty() {
  await show("C20", emptyFixture(), policy.repos.empty);
  const dom = await readDom();
  const ok = dom.kind === "empty"
    && dom.message === "開いているプルリクエストはありません。"
    && dom.summaryTotal === "合計 0件";
  checks.push(check("C20", ok ? "pass" : "fail", {
    expected: "開いているプルリクエストはありません。 / 合計 0件",
    actual: { kind: dom.kind, message: dom.message, summaryTotal: dom.summaryTotal },
    evidence: await shot("C20-empty.png"),
  }));
}

async function runReloadErrors() {
  const results = [];
  for (const status of [500, 403, 429]) {
    results.push(await oneReloadError(status));
  }
  const ok = results.every((result) => result.result === "pass");
  checks.push(check("C21", ok ? "pass" : "fail", {
    expected: "失敗した再取得のあと、絞り込みを変えてもエラー・一覧・集計・最終更新が残る",
    actual: results.map((result) => result.actual),
    evidence: "screens/C21-500.png",
    note: "500 は通常の間隔、403 と 429 は 3600000ms。再試行が成功すると復帰する",
  }));
}

async function oneReloadError(status) {
  const fixture = screenFixture();
  const phaseName = `C21-${status}`;
  await show(phaseName, fixture, policy.repos.screen);
  const base = await readDom();
  await phase(`${phaseName}-fail`, { fixture, repository: policy.repos.screen, errorStatus: status });
  await page.click("#refresh-now");
  await settle();
  const failed = await readDom();
  const delay = (await pending())[0]?.delay ?? null;
  const expectedDelay = status === 500 ? fixture.intervalMs : policy.rateLimitBackoffMs;
  const expectedKind = status === 500 ? "unavailable" : "rate_limit";
  await page.select("#filter-status", "changes_requested");
  const changes = await readDom();
  await page.select("#filter-status", "merged");
  const merged = await readDom();
  await page.select("#filter-author", "user:cara");
  const authored = await readDom();
  await page.select("#filter-status", "approved");
  const none = await readDom();
  await page.select("#filter-status", "*");
  const restored = await readDom();
  const evidence = await shot(`C21-${status}.png`);
  const steps = [failed, changes, merged, authored, none, restored];
  const kept = steps.every((step) =>
    step.kind === expectedKind
    && step.summaryPresent
    && step.summaryTotal === base.summaryTotal
    && step.updatedAt === base.updatedAt
    && step.filtersHidden === false
    && step.message.length > 0
  );
  const sequenceOk = changes.rowCount > 0 && merged.rowCount > 0 && none.rowCount === 0 && none.filterEmpty && restored.rowCount > 0;
  await phase(`${phaseName}-recover`, { fixture, repository: policy.repos.screen });
  await page.evaluate(() => window.__fireNext());
  await settle();
  const recoveredDom = await readDom();
  const recovered = recoveredDom.kind === "" && recoveredDom.updatedAt !== base.updatedAt && recoveredDom.summaryPresent;
  return judgeC21({
    ...none,
    expectedKind,
    expectedTotal: base.summaryTotal,
    expectedUpdatedAt: base.updatedAt,
    expectedDelay,
    delay,
    recovered: recovered && kept && sequenceOk,
    evidence,
    note: `HTTP ${status}`,
  });
}

async function runReal() {
  const live = await readRateLimit();
  const remaining = live?.remaining ?? remainingBefore;
  const targets = realMode === "skip"
    ? []
    : realMode === "force"
      ? ["qs", "team-dashboard"]
      : chooseRealTargets(remaining, policy);
  if (!targets.includes("qs")) {
    checks.push(check("C08", "skipped", { note: skipNote("qs", remaining), expected: "ljharb/qs", actual: remaining }));
  } else {
    await runRealTarget("C08", "qs");
  }
  if (!targets.includes("team-dashboard")) {
    checks.push(check("C09", "skipped", { note: skipNote("team-dashboard", remaining), expected: "motothon/team-dashboard", actual: remaining }));
  } else {
    await runRealTarget("C09", "team-dashboard");
  }
}

function skipNote(name, remaining) {
  if (realMode === "skip") return `${name} は --real skip`;
  return `${name} は残量 ${remaining} のためスキップ`;
}

async function runRealTarget(id, name) {
  const repository = policy.repos[name];
  const phaseName = id;
  await fresh();
  await phase(phaseName, { live: true, repository });
  current.repository = repository;
  current.fixture = null;
  await typeRepo(repository);
  await settle();
  const perDisplay = net.gets(phaseName);
  const first = await readDom();
  const blocked = first.kind === "rate_limit" || first.kind === "unavailable" || first.kind === "not_found";
  let hour = perDisplay;
  let interval = (await pending())[0]?.delay ?? null;
  if (!blocked) {
    await advanceBy(3_600_000);
    hour = net.gets(phaseName);
    interval = (await pending())[0]?.delay ?? null;
  }
  const model = modelReal(repository);
  const comparable = first.rows.filter((row) => row.status !== "unfetched");
  const mismatches = judgeRows(comparable, model.expected);
  const hasUnfetched = first.rows.some((row) => row.status === "unfetched");
  const nowMs = await page.evaluate(() => Date.now());
  const expectedInterval = delayFromObservation({
    gets: perDisplay,
    hasUnfetched,
    resetAtMs: model.resetAtMs,
    nowMs,
  });
  const ok = first.rowCount === model.rows.length
    && first.rowCount === model.openCount + model.mergedCount
    && model.mergedCount <= 10
    && first.summaryTotal === `合計 ${model.rows.length}件`
    && mismatches.length === 0
    && interval === expectedInterval;
  checks.push(check(id, ok ? "pass" : "fail", {
    expected: "行数 = 開いている件数 + マージ済み(10以下)、集計の合計 = 行数、取れた行は判定器と一致、間隔が GET 数か reset と一致",
    actual: {
      rowCount: first.rowCount,
      openCount: model.openCount,
      mergedCount: model.mergedCount,
      summaryTotal: first.summaryTotal,
      mismatches: mismatches.slice(0, 5),
      interval,
      expectedInterval,
      hasUnfetched,
    },
    evidence: await shot(`${id}.png`),
  }));
  calls[name] = {
    perDisplay,
    hour,
    openPages: model.openPages,
    closedPages: model.closedPages,
    openCount: model.openCount,
    remaining: model.remaining,
  };
  measured.push({
    name,
    perDisplay,
    remaining: model.remaining,
    openPages: model.openPages,
    closedPages: model.closedPages,
    openCount: model.openCount,
  });
}

function modelReal(repository) {
  const open = [];
  const closed = [];
  const reviews = new Map();
  const openUrls = [];
  const closedUrls = [];
  for (const [url, fetched] of net.state.bodies) {
    const parsed = parsePullUrl(url);
    if (!parsed || parsed.repository !== repository || fetched.status !== 200) continue;
    const body = JSON.parse(fetched.body);
    if (parsed.kind === "open") openUrls.push({ page: parsed.page, body });
    else if (parsed.kind === "closed") closedUrls.push({ page: parsed.page, body });
    else reviews.set(parsed.number, (Array.isArray(body) ? body : []).map(apiReviewToReview).filter(Boolean));
  }
  openUrls.sort((a, b) => a.page - b.page);
  closedUrls.sort((a, b) => a.page - b.page);
  for (const page of openUrls) open.push(...page.body.map(apiToRow));
  for (const page of closedUrls) closed.push(...page.body.map(apiToRow));
  const openNumbers = new Set(open.map((item) => item.number));
  const merged = [];
  for (const item of closed) {
    if (!item.merged || openNumbers.has(item.number)) continue;
    merged.push(item);
    if (merged.length >= 10) break;
  }
  const rows = open.map((item) => ({
    ...item,
    reviews: reviews.get(item.number) ?? [],
    status: classifyReviewStatus(item, reviews.get(item.number) ?? []),
  }));
  for (const item of merged) {
    item.status = "merged";
    rows.push(item);
  }
  return {
    rows,
    expected: new Map(rows.map((item) => [item.number, item.status])),
    openCount: open.length,
    mergedCount: merged.length,
    openPages: openUrls.length,
    closedPages: closedUrls.length,
    remaining: modelRemaining(repository),
    resetAtMs: modelReset(repository),
  };
}

function modelRemaining(repository) {
  let first = null;
  for (const entry of net.state.entries) {
    if (entry.method !== "GET" || entry.remaining == null) continue;
    if (!entry.url.includes(`/repos/${repository}/`)) continue;
    first = Number(entry.remaining);
    break;
  }
  return first == null ? null : first + 1;
}

function modelReset(repository) {
  let reset = null;
  for (const entry of net.state.entries) {
    if (entry.method !== "GET" || entry.reset == null) continue;
    if (!entry.url.includes(`/repos/${repository}/`)) continue;
    reset = Number(entry.reset) * 1000;
  }
  return reset;
}

function apiToRow(value) {
  const merged = typeof value.merged === "boolean" ? value.merged : typeof value.merged_at === "string";
  return {
    number: value.number,
    title: value.title,
    author: value.user && typeof value.user.login === "string" ? value.user.login : "",
    draft: value.draft === true,
    merged,
    state: value.state,
  };
}

function apiReviewToReview(value) {
  if (!value || typeof value.id !== "number" || typeof value.state !== "string") return null;
  const reviewer = value.user && typeof value.user.login === "string" ? value.user.login : "";
  if (!reviewer) return null;
  return {
    id: value.id,
    reviewer,
    state: value.state,
    submittedAt: typeof value.submitted_at === "string" ? value.submitted_at : "",
  };
}

function pushCallChecks() {
  if (measured.length > 0) {
    checks.push(judgeC13({ targets: measured, maxGetsPerDisplay: policy.maxGetsPerDisplay }));
  }
  if (!want("mock") && !want("real")) return;
  const qsHour = calls.qs.hour;
  const teamHour = calls["team-dashboard"].hour;
  const expressHour = calls.express.hour;
  if (expressHour == null && qsHour == null && teamHour == null) return;
  if (qsHour == null || teamHour == null || expressHour == null) {
    if (expressHour != null && expressHour > policy.hourBudget) {
      checks.push(check("C15", "known_gap", {
        expected: `express は ${policy.hourBudget} 以下`,
        actual: { qs: qsHour, "team-dashboard": teamHour, express: expressHour },
        note: "known_gap は express だけ",
      }));
      return;
    }
    checks.push(check("C15", "skipped", {
      note: "1 時間の GET が揃っていない",
      actual: { qs: qsHour, "team-dashboard": teamHour, express: expressHour },
    }));
    return;
  }
  if (expressHour !== calls.express.perDisplay) {
    checks.push(check("C15", "fail", {
      expected: "express の間隔は 1 時間より長いので、時間内の GET は最初の表示と同じ",
      actual: { perDisplay: calls.express.perDisplay, hour: expressHour },
    }));
    return;
  }
  checks.push(judgeC15({
    qs: qsHour,
    teamDashboard: teamHour,
    express: expressHour,
    budget: policy.hourBudget,
  }));
}

async function show(phaseName, fixture, repository, fields = {}) {
  await fresh();
  await phase(phaseName, { fixture, repository, ...fields });
  await typeRepo(repository);
  await settle();
  await drainTimers();
}

async function fresh() {
  await page.goto(args.base, { waitUntil: "domcontentloaded" });
  await page.evaluate(() => localStorage.clear());
  await page.waitForSelector("#repository");
  await drainTimers();
}

async function phase(phaseName, fields) {
  current.fixture = fields.fixture ?? current.fixture;
  current.repository = fields.repository ?? current.repository;
  net.begin(phaseName, {
    remaining: policy.defaultRemaining,
    ...fields,
  });
  await page.evaluate((value) => { window.__phase = value; }, phaseName);
}

async function typeRepo(repository) {
  await page.$eval("#repository", (element, value) => { element.value = value; }, repository);
  await page.click("#submit");
}

async function settle() {
  await page.waitForFunction(() => {
    const kind = document.querySelector("#message")?.dataset.kind;
    return !document.querySelector("#submit").disabled && kind !== "loading";
  }, { timeout: 30_000 });
  await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 0)));
  let last = -1;
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const count = net.gets(net.state.phase);
    if (count === last) break;
    last = count;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  await drainTimers();
}

async function readDom() {
  return page.evaluate(() => {
    const rows = [...document.querySelectorAll("tr.pr-row")].map((row) => {
      const label = row.querySelector(".pr-status-label");
      const style = label ? getComputedStyle(label) : null;
      return {
        number: row.dataset.number,
        status: row.dataset.status,
        text: label ? label.textContent : "",
        color: style ? style.color : "",
        backgroundColor: style ? style.backgroundColor : "",
      };
    });
    const groups = [...document.querySelectorAll(".pr-summary-group")];
    const readGroup = (group) => group
      ? [...group.querySelectorAll("li")].map((item) => ({
        label: item.querySelector(".pr-summary-label")?.textContent ?? "",
        count: item.querySelector(".pr-summary-count")?.textContent ?? "",
      }))
      : [];
    return {
      message: document.querySelector("#message")?.textContent ?? "",
      kind: document.querySelector("#message")?.dataset.kind ?? "",
      filtersHidden: document.querySelector("#filters")?.hidden ?? true,
      updatedAt: document.querySelector("#updated-at")?.textContent ?? "",
      summaryPresent: Boolean(document.querySelector(".pr-summary")),
      summaryTotal: document.querySelector(".pr-summary-total")?.textContent ?? "",
      filterEmpty: document.querySelector(".pr-filter-empty")?.textContent ?? "",
      rows,
      rowCount: rows.length,
      labels: rows.map((row) => ({ status: row.status, color: row.color, backgroundColor: row.backgroundColor })),
      summaryStatus: readGroup(groups[0]),
      summaryAuthor: readGroup(groups[1]),
    };
  });
}

function expectedMap(fixture) {
  return new Map(fixture.rows.map((row) => [row.number, row.status]));
}

function summaryMatches(dom, rows) {
  const expected = summarize(rows);
  if (dom.summaryTotal !== `合計 ${expected.total}件`) return false;
  if (dom.summaryStatus.length !== expected.byStatus.length) return false;
  const statusOk = expected.byStatus.every((item, index) => {
    const got = dom.summaryStatus[index];
    return got.label === STATUS_LABELS[item.status] && got.count === `${item.count}件`;
  });
  const authorOk = expected.byAuthor.length === dom.summaryAuthor.length && expected.byAuthor.every((item, index) => {
    const got = dom.summaryAuthor[index];
    return got.label === authorLabel(item.author) && got.count === `${item.count}件`;
  });
  return statusOk && authorOk;
}

function listGets(phaseName) {
  let count = 0;
  for (const entry of net.state.entries) {
    if (entry.phase !== phaseName || entry.method !== "GET") continue;
    const parsed = parsePullUrl(entry.url);
    if (parsed && parsed.kind !== "reviews") count += 1;
  }
  return count;
}

function countKind(phaseName, kind) {
  const urls = new Set();
  for (const entry of net.state.entries) {
    if (entry.phase !== phaseName || entry.method !== "GET") continue;
    const parsed = parsePullUrl(entry.url);
    if (parsed?.kind === kind) urls.add(entry.url);
  }
  return urls.size;
}

async function pending() {
  return page.evaluate(() => window.__pending());
}

async function setOffset(ms) {
  await page.evaluate((value) => window.__setOffset(value), ms);
}

async function advanceBy(ms) {
  for (let step = 0; step < 8; step += 1) {
    const state = await page.evaluate(() => ({
      vt: window.__vt(),
      start: window.__clockStart,
      pending: window.__pending(),
    }));
    const target = state.start + ms;
    const next = state.pending.slice().sort((a, b) => a.fireAt - b.fireAt)[0];
    if (!next || next.fireAt > target) {
      if (state.vt !== target) await setOffset(ms);
      await drainTimers();
      return;
    }
    await setOffset(next.fireAt - state.start);
    await settle();
  }
}

async function drainTimers() {
  const entries = await page.evaluate(() => (window.__timerLog ? window.__timerLog() : []));
  for (const entry of entries) appendFileSync(timerLog, `${JSON.stringify(entry)}\n`);
}

async function shot(name) {
  const file = path.join(out, "screens", name);
  await page.screenshot({ path: file });
  return `screens/${name}`;
}

async function readRateLimit() {
  try {
    const response = await fetch("https://api.github.com/rate_limit");
    const body = await response.json();
    return {
      limit: body.resources?.core?.limit ?? null,
      remaining: body.resources?.core?.remaining ?? null,
      reset: body.resources?.core?.reset ?? null,
    };
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) };
  }
}

function parseArgs(argv) {
  const parsed = {};
  for (let index = 0; index < argv.length; index += 1) {
    const key = argv[index];
    if (!key.startsWith("--")) continue;
    parsed[key.slice(2)] = argv[index + 1];
    index += 1;
  }
  return parsed;
}
