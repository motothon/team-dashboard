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

const skillRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const policy = JSON.parse(readFileSync(path.join(skillRoot, "lib", "policy.json"), "utf8"));
const failures = [];

function expect(name, condition) {
  if (!condition) failures.push(name);
}

const shifted = judgeC11({ actual: 11_232_000, expected: 11_232_001, forbidden: 11_952_000 });
expect("a result", shifted.result === "fail");
expect("a exit", exitCode(verdictOf([shifted])) === 1);

const child = spawnSync(process.execPath, [
  "--input-type=module",
  "--eval",
  `import { exitCode, judgeC11, verdictOf } from ${JSON.stringify(pathToFileURL(path.join(skillRoot, "lib/checks.mjs")).href)};
   const result = judgeC11({ actual: 11232000, expected: 11232001, forbidden: 11952000 });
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

const strict = judgeC14({ afterFirst403: 95, strict: true });
expect("d14", strict.result === "fail");
const gap = judgeC14({ afterFirst403: 95, strict: false });
expect("d14 gap", gap.result === "known_gap");

expect("remain 30", sameTargets(chooseRealTargets(30, policy), ["qs", "team-dashboard"]));
expect("remain 29", sameTargets(chooseRealTargets(29, policy), ["team-dashboard"]));
expect("remain 20", sameTargets(chooseRealTargets(20, policy), ["team-dashboard"]));
expect("remain 19", sameTargets(chooseRealTargets(19, policy), []));

const repoRoot = path.resolve(skillRoot, "../../..");
const runDir = path.join(repoRoot, "verification-artifacts", ".run");
const launchScript = path.join(skillRoot, "scripts", "launch.sh");
const teardownScript = path.join(skillRoot, "scripts", "teardown.sh");
mkdirSync(runDir, { recursive: true });
const savedPid = readMaybe(path.join(runDir, "server.pid"));
const savedIdentity = readMaybe(path.join(runDir, "server.identity"));

const taken = await occupy();
const launchOccupied = runBash(launchScript, ["--port", String(taken.port)]);
const takenAlive = alive(taken.pid) && (await portOpen(taken.port));
taken.child.kill("SIGTERM");
expect("port-taken launch fails", launchOccupied.status !== 0);
expect("port-taken stranger lives", takenAlive);
expect("port-taken pid file", !pidFileIs(taken.pid));

const canary = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
await new Promise((resolve) => canary.once("spawn", resolve));
writeFileSync(path.join(runDir, "server.pid"), `${canary.pid}\n`);
rmSync(path.join(runDir, "server.identity"), { force: true });
const teardownStranger = runBash(teardownScript, []);
expect("stranger teardown status", teardownStranger.status === 0);
expect("stranger lives", alive(canary.pid));

for (const bad of ["0", "-1", "nope"]) {
  writeFileSync(path.join(runDir, "server.pid"), `${bad}\n`);
  const result = runBash(teardownScript, []);
  expect(`bad pid ${bad} status`, result.status === 0);
  expect(`bad pid ${bad} canary`, alive(canary.pid));
}
canary.kill("SIGTERM");

const hidden = await listen(0);
hidden.server.close();
const fakeBin = mkdtempSync(path.join(os.tmpdir(), "verify-curl-"));
writeFileSync(path.join(fakeBin, "curl"), "#!/bin/sh\nexit 1\n");
chmodSync(path.join(fakeBin, "curl"), 0o755);
const launchBroken = runBash(launchScript, ["--port", String(hidden.port)], {
  PATH: `${fakeBin}:${process.env.PATH ?? ""}`,
});
expect("mid-fail launch status", launchBroken.status !== 0);
expect("mid-fail port free", await waitFor(() => portFree(hidden.port)));
expect("mid-fail no vite", !cmdlineHas(hidden.port));
rmSync(fakeBin, { recursive: true, force: true });

if (savedPid == null) rmSync(path.join(runDir, "server.pid"), { force: true });
else writeFileSync(path.join(runDir, "server.pid"), savedPid);
if (savedIdentity == null) rmSync(path.join(runDir, "server.identity"), { force: true });
else writeFileSync(path.join(runDir, "server.identity"), savedIdentity);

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

function runBash(script, args, env) {
  return spawnSync(script, args, {
    cwd: repoRoot,
    encoding: "utf8",
    env: { ...process.env, ...env },
    timeout: 90_000,
  });
}

function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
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

async function occupy() {
  const probe = await listen(0);
  const port = probe.port;
  await new Promise((resolve) => probe.server.close(resolve));
  const child = spawn(process.execPath, ["-e", `const net=require("net"); net.createServer().listen(${port},"127.0.0.1"); setInterval(()=>{},1000);`], {
    stdio: "ignore",
  });
  const opened = await waitFor(() => portOpen(port));
  if (!opened) throw new Error(`could not occupy ${port}`);
  return { child, pid: child.pid, port };
}

async function waitFor(check) {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    if (await check()) return true;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  return false;
}
