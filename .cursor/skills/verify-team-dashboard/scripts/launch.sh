#!/usr/bin/env bash
# Build, then serve dist with vite preview. Prints the port. Records only this server's pid.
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

npx vite preview --port "$port" --strictPort --host 127.0.0.1 >"$run_dir/preview.log" 2>&1 &
echo $! >"$run_dir/launcher.pid"

ready=0
for _ in $(seq 1 30); do
  if curl -sf -o /dev/null "http://127.0.0.1:${port}/"; then
    ready=1
    break
  fi
  sleep 0.5
done

if [[ "$ready" -ne 1 ]]; then
  echo "preview did not return 200 on port $port" >&2
  kill "$(cat "$run_dir/launcher.pid")" 2>/dev/null || true
  exit 1
fi

listener="$(lsof -nP -iTCP:"$port" -sTCP:LISTEN -t | head -n 1)"
if [[ -z "$listener" ]]; then
  echo "no listener on port $port" >&2
  kill "$(cat "$run_dir/launcher.pid")" 2>/dev/null || true
  exit 1
fi
echo "$listener" >"$run_dir/server.pid"
echo "$port" >"$run_dir/port"
echo "$port"
