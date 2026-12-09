#!/usr/bin/env bash
# Stop the process this launch recorded. Never signal pid 0, -1, or a reused pid.
set -euo pipefail

skill_dir="$(cd "$(dirname "$0")/.." && pwd)"
root="$(cd "$skill_dir/../../.." && pwd)"
run_dir="$root/verification-artifacts/.run"
pid_file="$run_dir/server.pid"
if [[ ! -f "$pid_file" ]]; then
  exit 0
fi
pid="$(tr -d '[:space:]' < "$pid_file")"
if [[ ! "$pid" =~ ^[1-9][0-9]*$ ]]; then
  exit 0
fi
node "$skill_dir/lib/proc.mjs" teardown "$run_dir"
