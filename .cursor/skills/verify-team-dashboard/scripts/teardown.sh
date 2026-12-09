#!/usr/bin/env bash
# Stop the pid written by launch.sh. Do not signal a process by name.
set -euo pipefail

skill_dir="$(cd "$(dirname "$0")/.." && pwd)"
root="$(cd "$skill_dir/../../.." && pwd)"
pid_file="$root/verification-artifacts/.run/server.pid"
if [[ ! -f "$pid_file" ]]; then
  exit 0
fi
pid="$(cat "$pid_file")"
if [[ -z "$pid" ]]; then
  exit 0
fi
if kill -0 "$pid" 2>/dev/null; then
  kill "$pid"
  for _ in 1 2 3 4 5 6 7 8 9 10; do
    if ! kill -0 "$pid" 2>/dev/null; then
      exit 0
    fi
    sleep 0.2
  done
  kill -9 "$pid" 2>/dev/null || true
fi
exit 0
