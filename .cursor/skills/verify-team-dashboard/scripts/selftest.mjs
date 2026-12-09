#!/usr/bin/env node
/**
 * Proves the judgments fail when the observation is wrong, without editing the app.
 * This process exits 0. The cases it spawns exit 1.
 */
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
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

if (failures.length > 0) {
  console.error(failures.join("\n"));
  process.exit(1);
}
console.log("selftest ok");

function sameTargets(actual, expected) {
  return actual.length === expected.length && actual.every((item, index) => item === expected[index]);
}
