#!/usr/bin/env bash
# Read-only health check. Exit 0 when the instance is worth driving, 2 otherwise.
set -euo pipefail

json=0
if [[ "${1:-}" == "--json" ]]; then
  json=1
fi

skill_dir="$(cd "$(dirname "$0")/.." && pwd)"
root="$(cd "$skill_dir/../../.." && pwd)"
export VERIFY_SKILL="$skill_dir"
export VERIFY_ROOT="$root"
missing=""
for cmd in node npm curl git rg; do
  if ! command -v "$cmd" >/dev/null 2>&1; then
    missing="${missing}${cmd} "
  fi
done
export VERIFY_MISSING_COMMANDS="$missing"

node --input-type=module <<'EOF'
import { existsSync } from "node:fs";
import net from "node:net";
import path from "node:path";

const skill = process.env.VERIFY_SKILL;
const root = process.env.VERIFY_ROOT;
const chrome = process.env.CHROME_PATH || "/usr/bin/google-chrome";
const problems = [];
if (process.platform !== "linux") problems.push("Linux 以外では /proc が使えず動かない");
for (const cmd of (process.env.VERIFY_MISSING_COMMANDS || "").trim().split(/\s+/).filter(Boolean)) {
  problems.push(`コマンドがない: ${cmd}`);
}
const nodeMajor = Number(process.versions.node.split(".")[0]);
if (nodeMajor < 22) problems.push(`Node ${process.versions.node} は 22 未満`);
if (!existsSync(path.join(root, "node_modules", "vite"))) problems.push("リポジトリの node_modules がない");
if (!existsSync(path.join(skill, "node_modules", "puppeteer-core"))) problems.push("スキルの node_modules がない");
if (!existsSync(chrome)) problems.push(`Chrome がない: ${chrome}`);

const freePort = await new Promise((resolve) => {
  const server = net.createServer();
  server.listen(0, "127.0.0.1", () => {
    const address = server.address();
    const port = typeof address === "object" && address ? address.port : 0;
    server.close(() => resolve(port));
  });
  server.on("error", () => resolve(0));
});
if (!freePort) problems.push("空きポートがない");

let rateLimit = null;
try {
  const response = await fetch("https://api.github.com/rate_limit", {
    headers: { Accept: "application/vnd.github+json", "User-Agent": "verify-team-dashboard" },
  });
  const body = await response.json();
  rateLimit = {
    limit: body.resources?.core?.limit ?? null,
    remaining: body.resources?.core?.remaining ?? null,
    reset: body.resources?.core?.reset ?? null,
  };
  if (rateLimit.remaining == null) problems.push("/rate_limit の残量が読めない");
} catch (error) {
  problems.push(`rate_limit: ${error instanceof Error ? error.message : String(error)}`);
}

const report = {
  ok: problems.length === 0,
  node: process.versions.node,
  chrome,
  rootModules: existsSync(path.join(root, "node_modules", "vite")),
  skillModules: existsSync(path.join(skill, "node_modules", "puppeteer-core")),
  freePort,
  rateLimit,
  problems,
};
process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
process.exit(report.ok ? 0 : 2);
EOF
status=$?
if [[ "$json" -eq 0 && "$status" -ne 0 ]]; then
  echo "doctor: unhealthy" >&2
fi
exit "$status"
