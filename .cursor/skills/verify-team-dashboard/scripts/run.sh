#!/usr/bin/env bash
# doctor, then the requested suite, then teardown and the report.
set -euo pipefail

suite="all"
real="auto"
out=""
sha=""

while [[ $# -gt 0 ]]; do
  case "$1" in
    --suite)
      suite="$2"
      shift 2
      ;;
    --real)
      real="$2"
      shift 2
      ;;
    --out)
      out="$2"
      shift 2
      ;;
    --sha)
      sha="$2"
      shift 2
      ;;
    *)
      echo "unknown arg: $1" >&2
      exit 1
      ;;
  esac
done

skill_dir="$(cd "$(dirname "$0")/.." && pwd)"
root="$(cd "$skill_dir/../../.." && pwd)"
cd "$root"

if [[ -z "$sha" ]]; then
  sha="$(git rev-parse HEAD)"
fi
dirty=0
if [[ -n "$(git status --porcelain)" ]]; then
  dirty=1
fi
if [[ -z "$out" ]]; then
  if [[ "$dirty" -eq 1 ]]; then
    out="$root/verification-artifacts/${sha}-dirty-$(date -u +%Y%m%dT%H%M%SZ)"
  else
    out="$root/verification-artifacts/${sha}"
  fi
fi
mkdir -p "$out"

set +e
doctor_json="$("$skill_dir/scripts/doctor.sh" --json)"
doctor_status=$?
set -e
printf '%s\n' "$doctor_json" >"$out/doctor.json"
if [[ "$doctor_status" -ne 0 ]]; then
  exit 2
fi

port=""
cleanup() {
  "$skill_dir/scripts/teardown.sh" || true
}
if [[ "$suite" != "static" ]]; then
  trap cleanup EXIT
  port="$("$skill_dir/scripts/launch.sh")"
fi

started="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
set +e
node "$skill_dir/scripts/drive.mjs" \
  --suite "$suite" \
  --real "$real" \
  --out "$out" \
  --sha "$sha" \
  --dirty "$dirty" \
  --root "$root" \
  --base "http://127.0.0.1:${port}/" \
  --startedAt "$started"
drive_status=$?
set -e

if [[ "$suite" != "static" ]]; then
  cleanup
  trap - EXIT
fi
node "$skill_dir/scripts/report.mjs" "$out" | tee "$out/report.md"
exit "$drive_status"
