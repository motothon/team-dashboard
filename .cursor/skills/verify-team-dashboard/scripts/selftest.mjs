#!/usr/bin/env node
/**
 * Proves the judgments fail when the observation is wrong, without editing the app.
 * This process exits 0. The cases it spawns exit 1.
 */
import { spawn, spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  chooseRealTargets,
  exitCode,
  judgeC04,
  judgeC06,
  judgeC11,
  judgeC13,
  judgeC14,
  judgeC21,
  verdictOf,
} from "../lib/checks.mjs";
import { describe, isLive } from "../lib/proc.mjs";

const skillRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const policy = JSON.parse(readFileSync(path.join(skillRoot, "lib", "policy.json"), "utf8"));
const failures = [];

function expect(name, condition) {
  if (!condition) failures.push(name);
}

const shifted = judgeC11({ actual: 11_160_000, expected: 11_160_001, forbidden: 11_952_000 });
expect("a result", shifted.result === "fail");
expect("a exit", exitCode(verdictOf([shifted])) === 1);

const child = spawnSync(process.execPath, [
  "--input-type=module",
  "--eval",
  `import { exitCode, judgeC11, verdictOf } from ${JSON.stringify(pathToFileURL(path.join(skillRoot, "lib/checks.mjs")).href)};
   const result = judgeC11({ actual: 11160000, expected: 11160001, forbidden: 11952000 });
   if (result.result !== "fail") process.exit(3);
   process.exit(exitCode(verdictOf([result])));`,
], { encoding: "utf8" });
expect("a child", child.status === 1);

const c21 = judgeC21({
  kind: "rate_limit",
  expectedKind: "rate_limit",
  message: "",
  summaryPresent: false,
  summaryTotal: "",
  expectedTotal: "合計 11件",
  updatedAt: "",
  expectedUpdatedAt: "最終更新: 2026-12-09 00:00:00",
  filtersHidden: true,
  rowCount: 0,
  filterEmpty: "",
  delay: 3_600_000,
  expectedDelay: 3_600_000,
  recovered: false,
});
expect("b", c21.result === "fail");

const c06 = judgeC06({
  summaryPresent: false,
  summaryTotal: "",
  expectedTotal: "合計 11件",
  rowCount: 0,
  filterEmpty: "",
});
expect("c06", c06.result === "fail");

const same = "rgb(0, 0, 0)";
const c04 = judgeC04({
  labels: ["awaiting_review", "changes_requested", "approved", "merged"].map((status) => ({
    status,
    color: same,
    backgroundColor: same,
  })),
  rows: [
    { status: "awaiting_review" },
    { status: "merged" },
  ],
});
expect("c04", c04.result === "fail");

const capped = judgeC13({
  maxGetsPerDisplay: 100,
  targets: [{ name: "express", perDisplay: 155, openPages: 2, closedPages: 1, openCount: 152 }],
});
expect("d13", capped.result === "fail");
expect("d13 exit", exitCode(verdictOf([capped])) === 1);
const overBudget = judgeC13({
  targets: [{ name: "express", perDisplay: 155, remaining: 60 }],
});
expect("d13 budget", overBudget.result === "fail");
const expressShape = { name: "express", remaining: 60, openPages: 2, closedPages: 1, openCount: 152 };
for (const count of [55, 56, 57]) {
  const result = judgeC13({ targets: [{ ...expressShape, perDisplay: count }] });
  expect(`d13 ${count}`, result.result === "pass");
}
for (const count of [54, 58]) {
  const result = judgeC13({ targets: [{ ...expressShape, perDisplay: count }] });
  expect(`d13 ${count}`, result.result === "fail");
}
const reservedNine = judgeC13({ targets: [{ ...expressShape, perDisplay: 49 }] });
expect("d13 reserved 9", reservedNine.result === "fail");
const overCeiling = judgeC13({ targets: [{ ...expressShape, perDisplay: 61 }] });
expect("d13 ceiling", overCeiling.result === "fail");
const lowRemaining = judgeC13({
  targets: [{ name: "low", perDisplay: 2, remaining: 3, openPages: 1, closedPages: 1, openCount: 10 }],
});
expect("d13 low", lowRemaining.result === "pass");
const negativeReserve = judgeC13({
  targets: [{ name: "team-dashboard", perDisplay: 2, remaining: 2, openPages: 1, closedPages: 1, openCount: 8 }],
});
expect("d13 negative", negativeReserve.result === "pass");
const underBudget = judgeC13({
  targets: [{ name: "qs", perDisplay: 12, remaining: 57, openPages: 1, closedPages: 1, openCount: 10 }],
});
expect("d13 under", underBudget.result === "pass");

const late = judgeC14({
  scenarios: [{ name: "403/60", getsAfter: 3, failureSeen: true, gets: 10, remaining: 60 }],
});
expect("d14", late.result === "fail");
const stopped = judgeC14({
  scenarios: [{ name: "403/60", getsAfter: 0, failureSeen: true, gets: 7, remaining: 60 }],
});
expect("d14 stop", stopped.result === "pass");
const unseen = judgeC14({
  scenarios: [{ name: "403/60", getsAfter: 0, failureSeen: false, gets: 7, remaining: 60 }],
});
expect("d14 unseen", unseen.result === "fail");

expect("remain 30", sameTargets(chooseRealTargets(30, policy), ["qs", "team-dashboard"]));
expect("remain 29", sameTargets(chooseRealTargets(29, policy), ["team-dashboard"]));
expect("remain 20", sameTargets(chooseRealTargets(20, policy), ["team-dashboard"]));
expect("remain 19", sameTargets(chooseRealTargets(19, policy), []));

const repoRoot = path.resolve(skillRoot, "../../..");
const runDir = path.join(repoRoot, "verification-artifacts", ".run");
const launchScript = path.join(skillRoot, "scripts", "launch.sh");
const teardownScript = path.join(skillRoot, "scripts", "teardown.sh");
const pidPath = path.join(runDir, "server.pid");
const identityPath = path.join(runDir, "server.identity");
mkdirSync(runDir, { recursive: true });
const savedPid = readMaybe(pidPath);
const savedIdentity = readMaybe(identityPath);
const children = [];
const extraPids = [];

try {
  rmSync(pidPath, { force: true });
  rmSync(identityPath, { force: true });

  const http200 = await serve(200);
  children.push(http200.child);
  const launch200 = runBash(launchScript, ["--port", String(http200.port)]);
  expect("http200 status", launch200.status !== 0);
  expect("http200 stdout", launch200.stdout.trim() === "");
  expect("http200 no pid", readMaybe(pidPath) == null);
  expect("http200 no identity", readMaybe(identityPath) == null);
  expect("http200 stranger", isLive(http200.pid));

  const http404 = await serve(404);
  children.push(http404.child);
  const launch404 = runBash(launchScript, ["--port", String(http404.port)]);
  expect("http404 status", launch404.status === 1);
  expect("http404 stdout", launch404.stdout.trim() === "");
  expect("http404 stranger", isLive(http404.pid));

  const during = await freePort();
  const duringPid = path.join(os.tmpdir(), `verify-during-${during}.pid`);
  const duringStarted = Date.now();
  const launchDuring = runBash(launchScript, ["--port", String(during)], {
    VERIFY_LAUNCH_DURING_BUILD: `node ${binderPath()} ${during} ${duringPid} hang`,
  });
  const duringStranger = Number(readFileSync(duringPid, "utf8").trim());
  extraPids.push(duringStranger);
  expect("during-build status", launchDuring.status !== 0);
  expect("during-build stdout", launchDuring.stdout.trim() === "");
  expect("during-build time", Date.now() - duringStarted < 15000);
  expect("during-build in use", launchDuring.stderr.includes("in use"));
  expect("during-build no pid", readMaybe(pidPath) == null);
  expect("during-build stranger", isLive(duringStranger));

  const race = await freePort();
  const racePid = path.join(os.tmpdir(), `verify-race-${race}.pid`);
  const launchRace = runBash(launchScript, ["--port", String(race)], {
    VERIFY_LAUNCH_BEFORE_BIND: `node ${binderPath()} ${race} ${racePid} 200`,
  });
  const raceStranger = Number(readFileSync(racePid, "utf8").trim());
  extraPids.push(raceStranger);
  expect("race status", launchRace.status !== 0);
  expect("race stdout", launchRace.stdout.trim() === "");
  expect("race no pid", readMaybe(pidPath) == null);
  expect("race stranger", isLive(raceStranger));
  expect("race no vite", !cmdlineHas(race));

  const hang = await freePort();
  const hangPid = path.join(os.tmpdir(), `verify-hang-${hang}.pid`);
  const hangStarted = Date.now();
  const launchHang = runBash(launchScript, ["--port", String(hang)], {
    VERIFY_LAUNCH_BEFORE_BIND: `node ${binderPath()} ${hang} ${hangPid} hang`,
  }, 20000);
  const hangStranger = Number(readFileSync(hangPid, "utf8").trim());
  extraPids.push(hangStranger);
  expect("hang status", launchHang.status !== 0 && launchHang.status !== null);
  expect("hang stdout", (launchHang.stdout ?? "").trim() === "");
  expect("hang time", Date.now() - hangStarted < 15000);
  expect("hang no pid", readMaybe(pidPath) == null);
  expect("hang stranger", isLive(hangStranger));
  expect("hang no vite", !cmdlineHas(hang));

  const canary = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
  children.push(canary);
  await waitFor(() => Promise.resolve(isLive(canary.pid)));
  const snapshot = describe(canary.pid);
  writeIdentity(canary.pid, { starttime: "1", cmdline: snapshot.cmdline });
  expect("starttime mismatch", runBash(teardownScript, []).status === 0 && isLive(canary.pid));
  writeIdentity(canary.pid, { starttime: snapshot.starttime, cmdline: Buffer.from("nope").toString("base64") });
  expect("cmdline mismatch", runBash(teardownScript, []).status === 0 && isLive(canary.pid));

  rmSync(identityPath, { force: true });
  writeFileSync(pidPath, `${canary.pid}\n`);
  expect("stranger without identity", runBash(teardownScript, []).status === 0 && isLive(canary.pid));

  for (const bad of ["0", "-1", "nope"]) {
    writeFileSync(pidPath, `${bad}\n`);
    expect(`bad pid ${bad}`, runBash(teardownScript, []).status === 0 && isLive(canary.pid));
  }

} finally {
  for (const child of children) child.kill("SIGTERM");
  for (const pid of extraPids) {
    try { process.kill(pid, "SIGTERM"); } catch { /* already gone */ }
  }
  if (savedPid == null) rmSync(pidPath, { force: true });
  else writeFileSync(pidPath, savedPid);
  if (savedIdentity == null) rmSync(identityPath, { force: true });
  else writeFileSync(identityPath, savedIdentity);
}

if (failures.length > 0) {
  console.error(failures.join("\n"));
  process.exit(1);
}
console.log("selftest ok");

function sameTargets(actual, expected) {
  return actual.length === expected.length && actual.every((item, index) => item === expected[index]);
}

function readMaybe(file) {
  try {
    return readFileSync(file);
  } catch {
    return null;
  }
}

function runBash(script, args, env, timeout = 90_000) {
  return spawnSync(script, args, {
    cwd: repoRoot,
    encoding: "utf8",
    env: { ...process.env, ...env },
    timeout,
  });
}

function listen(port) {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => {
      const address = server.address();
      resolve({ server, port: address.port, pid: process.pid });
    });
  });
}

function portOpen(port) {
  return new Promise((resolve) => {
    const socket = net.connect(port, "127.0.0.1");
    socket.once("connect", () => {
      socket.end();
      resolve(true);
    });
    socket.once("error", () => resolve(false));
  });
}

function portFree(port) {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.once("error", () => resolve(false));
    server.listen(port, "127.0.0.1", () => {
      server.close(() => resolve(true));
    });
  });
}

function pidFileIs(pid) {
  try {
    return readFileSync(path.join(runDir, "server.pid"), "utf8").trim() === String(pid);
  } catch {
    return false;
  }
}

function cmdlineHas(port) {
  const needle = `--port\u0000${port}\u0000`;
  for (const entry of readdirSync("/proc")) {
    if (!/^\d+$/.test(entry)) continue;
    try {
      const text = readFileSync(`/proc/${entry}/cmdline`, "utf8");
      if (text.includes("vite.js") && text.includes(needle)) return true;
    } catch {
      // The process can exit while we read.
    }
  }
  return false;
}

function binderPath() {
  if (binderPath.file) return binderPath.file;
  const dir = mkdtempSync(path.join(os.tmpdir(), "verify-bind-"));
  const file = path.join(dir, "bind.mjs");
  writeFileSync(file, [
    'import { spawn } from "node:child_process";',
    'import { writeFileSync } from "node:fs";',
    'import net from "node:net";',
    "const port = Number(process.argv[2]);",
    "const pidFile = process.argv[3];",
    "const mode = process.argv[4];",
    "const code = mode === \"hang\"",
    "  ? `const net=require(\"net\"); net.createServer((s)=>{s.on(\"error\",()=>{})}).listen(${port},\"127.0.0.1\"); setInterval(()=>{},1000);`",
    "  : `const http=require(\"http\"); http.createServer((q,r)=>{r.writeHead(200); r.end(\"ok\")}).listen(${port},\"127.0.0.1\"); setInterval(()=>{},1000);`;",
    'const child = spawn(process.execPath, ["-e", code], { detached: true, stdio: "ignore" });',
    "child.unref();",
    "writeFileSync(pidFile, String(child.pid) + \"\\n\");",
    "const deadline = Date.now() + 3000;",
    "while (Date.now() < deadline) {",
    "  const open = await new Promise((resolve) => {",
    '    const socket = net.connect(port, "127.0.0.1");',
    '    socket.once("connect", () => { socket.end(); resolve(true); });',
    '    socket.once("error", () => resolve(false));',
    "  });",
    "  if (open) process.exit(0);",
    "  await new Promise((resolve) => setTimeout(resolve, 20));",
    "}",
    "process.exit(1);",
    "",
  ].join("\n"));
  binderPath.file = file;
  return file;
}

async function freePort() {
  const probe = await listen(0);
  const port = probe.port;
  await new Promise((resolve) => probe.server.close(resolve));
  return port;
}

async function serve(statusCode) {
  const probe = await listen(0);
  const port = probe.port;
  await new Promise((resolve) => probe.server.close(resolve));
  const child = spawn(process.execPath, ["-e", `const http=require("http"); http.createServer((req,res)=>{res.writeHead(${statusCode}); res.end("x");}).listen(${port},"127.0.0.1"); setInterval(()=>{},1000);`], {
    stdio: "ignore",
  });
  const opened = await waitFor(async () => {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/`);
      return response.status === statusCode;
    } catch {
      return false;
    }
  });
  if (!opened) throw new Error(`status ${statusCode} did not start`);
  return { child, pid: child.pid, port };
}

async function blackhole() {
  const probe = await listen(0);
  const port = probe.port;
  await new Promise((resolve) => probe.server.close(resolve));
  const child = spawn(process.execPath, ["-e", `const net=require("net"); net.createServer((socket)=>{socket.on("error",()=>{});}).listen(${port},"127.0.0.1"); setInterval(()=>{},1000);`], {
    stdio: "ignore",
  });
  const opened = await waitFor(() => portOpen(port));
  if (!opened) throw new Error("blackhole did not start");
  return { child, pid: child.pid, port };
}

function writeIdentity(pid, fields) {
  writeFileSync(pidPath, `${pid}\n`);
  writeFileSync(identityPath, `${JSON.stringify({ pid: String(pid), ...fields })}\n`);
}

async function waitFor(check) {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    if (await check()) return true;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  return false;
}
