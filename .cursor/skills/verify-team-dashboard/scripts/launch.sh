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
    const start = 4813;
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

cd "$root"
npm run build >"$run_dir/build.log" 2>&1

node "$root/node_modules/vite/bin/vite.js" preview --port "$port" --strictPort --host 127.0.0.1 >"$run_dir/preview.log" 2>&1 &
started_pid=$!
node "$skill_dir/lib/proc.mjs" write-identity "$run_dir" "$started_pid"
wrote_identity=1

ready=0
for _ in $(seq 1 30); do
  if ! kill -0 "$started_pid" 2>/dev/null; then
    echo "preview exited" >&2
    exit 1
  fi
  if curl -sf -o /dev/null "http://127.0.0.1:${port}/"; then
    ready=1
    break
  fi
  sleep 0.5
done

if [[ "$ready" -ne 1 ]]; then
  echo "preview did not return 200 on port $port" >&2
  exit 1
fi

finished=1
echo "$port" >"$run_dir/port"
echo "$port"
