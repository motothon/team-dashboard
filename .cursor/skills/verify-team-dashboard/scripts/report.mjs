#!/usr/bin/env node
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

const dir = process.argv[2];
if (!dir) {
  console.error("usage: report.mjs DIR");
  process.exit(1);
}
const summaryPath = path.join(dir, "summary.json");
if (!existsSync(summaryPath)) {
  process.stdout.write(`対象\n結論 incomplete\n\nsummary.json がない\n`);
  process.exit(0);
}
const summary = JSON.parse(readFileSync(summaryPath, "utf8"));

const titles = {
  C01: "typecheck",
  C02: "test",
  C03: "build",
  C04: "4状態の色と一覧",
  C05: "絞り込み",
  C06: "集計が絞り込みで残る",
  C07: "独立した判定器",
  C08: "qs",
  C09: "team-dashboard",
  C10: "152件の一覧と集計",
  C11: "152件の更新間隔",
  C12: "期限の1ms前と期限ちょうど",
  C13: "1回の表示の GET",
  C14: "403 のあとの GET",
  C15: "1時間の GET",
  C16: "初回の 403/429",
  C17: "500",
  C18: "404",
  C19: "入力の形式",
  C20: "0件",
  C21: "再取得の失敗後も一覧が残る",
  C22: "コメントでは状態が変わらない",
  C23: "タブを隠している間は止まる",
  C24: "今すぐ更新",
  C25: "構造の約束",
};

const lines = [];
lines.push(`対象 ${summary.sha}${summary.dirty ? " dirty" : ""}`);
lines.push(`結論 ${summary.verdict}`);
lines.push("");
lines.push("| ID | 内容 | 合否 | 確認方法 | 数値 | 証拠 |");
lines.push("| --- | --- | --- | --- | --- | --- |");
for (const item of summary.checks) {
  lines.push(`| ${item.id} | ${titles[item.id] ?? item.id} | ${item.result} | ${cell(item.note || item.expected)} | ${cell(item.actual)} | ${cell(item.evidence)} |`);
}
lines.push("");
lines.push("| 対象 | 1回の表示 | 1時間 | 最初の403のあと |");
lines.push("| --- | --- | --- | --- |");
for (const name of ["qs", "team-dashboard", "express"]) {
  const call = summary.calls?.[name] ?? {};
  lines.push(`| ${name} | ${show(call.perDisplay)} | ${show(call.hour)} | ${show(call.afterFirst403)} |`);
}
lines.push("");
lines.push(`実 API の残量 前 ${show(summary.rateLimit?.before?.remaining)} / 後 ${show(summary.rateLimit?.after?.remaining)}（realCalls ${summary.rateLimit?.realCalls ?? 0}、mode ${summary.rateLimit?.mode ?? ""}）`);
lines.push("");
const gaps = summary.checks.filter((item) => item.result === "known_gap");
const skipped = summary.checks.filter((item) => item.result === "skipped");
lines.push("known_gap");
if (gaps.length === 0) lines.push("- なし");
for (const item of gaps) lines.push(`- ${item.id}: ${cell(item.note || item.actual)}`);
lines.push("skipped");
if (skipped.length === 0) lines.push("- なし");
for (const item of skipped) lines.push(`- ${item.id}: ${cell(item.note || item.actual)}`);
lines.push("");
lines.push("最終確認時のヘッド SHA: （検証botが追記）");
process.stdout.write(`${lines.join("\n")}\n`);

function show(value) {
  return value == null ? "" : String(value);
}

function cell(value) {
  const text = typeof value === "string" ? value : JSON.stringify(value);
  return (text || "").replace(/\|/g, "/").replace(/\n/g, " ");
}
