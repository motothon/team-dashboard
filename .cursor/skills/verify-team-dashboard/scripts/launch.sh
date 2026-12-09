#!/usr/bin/env bash
# Build, then serve dist with vite preview. The pid file is the process we started.
set -euo pipefail

port=""
while [[ $# -gt 0 ]]; do
  case "$1" in
    --port)
      port="$2"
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
run_dir="$root/verification-artifacts/.run"
mkdir -p "$run_dir"

started_pid=""
finished=0
wrote_identity=0
stop_started() {
  if [[ "$finished" -eq 1 ]]; then
    return 0
  fi
  if [[ "$started_pid" =~ ^[1-9][0-9]*$ ]]; then
    node "$skill_dir/lib/proc.mjs" kill-tree "$started_pid" || true
  fi
  if [[ "$wrote_identity" -eq 1 ]]; then
    rm -f "$run_dir/server.pid" "$run_dir/server.identity"
  fi
}
trap stop_started EXIT

if [[ -z "$port" ]]; then
  port="$(node --input-type=module -e '
    import net from "node:net";
    const start = 5613;
    const tryPort = (candidate) => {
      const server = net.createServer();
      server.once("error", () => tryPort(candidate + 1));
      server.listen(candidate, "127.0.0.1", () => {
        server.close(() => process.stdout.write(String(candidate)));
      });
    };
    tryPort(start);
  ')"
fi

start_ms=$(date +%s%3N)
limit_ms=15000
ms_left() { echo $((limit_ms - ($(date +%s%3N) - start_ms))); }

if [[ -n "${VERIFY_LAUNCH_DURING_BUILD:-}" ]]; then
  bash -c "$VERIFY_LAUNCH_DURING_BUILD"
fi

cd "$root"
npm run build >"$run_dir/build.log" 2>&1

if (( $(ms_left) <= 0 )); then
  echo "launch exceeded 15s" >&2
  exit 1
fi

if ! node --input-type=module -e '
  import net from "node:net";
  const port = Number(process.argv[1]);
  const server = net.createServer();
  server.once("error", () => process.exit(1));
  server.listen(port, "127.0.0.1", () => server.close(() => process.exit(0)));
' "$port"; then
  echo "port $port is in use" >&2
  exit 1
fi

if [[ -n "${VERIFY_LAUNCH_BEFORE_BIND:-}" ]]; then
  bash -c "$VERIFY_LAUNCH_BEFORE_BIND"
fi

node "$root/node_modules/vite/bin/vite.js" preview --port "$port" --strictPort --host 127.0.0.1 >"$run_dir/preview.log" 2>&1 &
started_pid=$!
node "$skill_dir/lib/proc.mjs" write-identity "$run_dir" "$started_pid"
wrote_identity=1

ready=0
while (( $(ms_left) > 0 )); do
  left=$(ms_left)
  if (( left < 300 )); then
    break
  fi
  budget=$((left - 200))
  max_time="$((budget / 1000)).$(printf '%03d' $((budget % 1000)))"
  if curl -sf --max-time "$max_time" -o /dev/null "http://127.0.0.1:${port}/"; then
    if node "$skill_dir/lib/proc.mjs" listening "$started_pid" "$port"; then
      ready=1
      break
    fi
    echo "started process is not listening on port $port" >&2
    exit 1
  fi
  if ! node "$skill_dir/lib/proc.mjs" alive "$started_pid"; then
    echo "preview exited" >&2
    exit 1
  fi
  sleep 0.2
done

if [[ "$ready" -ne 1 ]]; then
  echo "preview did not return 200 on port $port" >&2
  exit 1
fi

finished=1
echo "$port" >"$run_dir/port"
echo "$port"
