import { readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const pidFileName = "server.pid";
const identityFileName = "server.identity";

export function isPositiveInt(value) {
  return /^[1-9]\d*$/.test(String(value).trim());
}

export function describe(pid) {
  const id = String(pid).trim();
  if (!isPositiveInt(id)) return null;
  try {
    const stat = readFileSync(`/proc/${id}/stat`, "utf8");
    const rest = stat.slice(stat.lastIndexOf(")") + 1).trim().split(/\s+/);
    const starttime = rest[19];
    if (!starttime) return null;
    const cmdline = readFileSync(`/proc/${id}/cmdline`);
    return { pid: id, starttime, cmdline: cmdline.toString("base64") };
  } catch {
    return null;
  }
}

function children(pid) {
  const kids = [];
  let entries = [];
  try {
    entries = readdirSync("/proc");
  } catch {
    return kids;
  }
  for (const entry of entries) {
    if (!/^\d+$/.test(entry)) continue;
    try {
      const text = readFileSync(`/proc/${entry}/status`, "utf8");
      const ppid = /^PPid:\s+(\d+)/m.exec(text);
      if (ppid && ppid[1] === String(pid)) kids.push(entry);
    } catch {
      // The process can exit while we read.
    }
  }
  return kids;
}

export function isLive(pid) {
  const id = String(pid).trim();
  if (!isPositiveInt(id)) return false;
  try {
    const stat = readFileSync(`/proc/${id}/stat`, "utf8");
    const state = stat.slice(stat.lastIndexOf(")") + 1).trim().split(/\s+/)[0];
    return state !== "Z" && state !== "X" && state !== "";
  } catch {
    return false;
  }
}

export function killTree(pid) {
  const id = String(pid).trim();
  if (!isPositiveInt(id)) return;
  for (const child of children(id)) killTree(child);
  try {
    process.kill(Number(id), "SIGTERM");
  } catch {
    return;
  }
  const deadline = Date.now() + 2000;
  while (Date.now() < deadline && isLive(id)) {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
  }
  if (!isLive(id)) return;
  for (const child of children(id)) {
    if (isPositiveInt(child)) {
      try {
        process.kill(Number(child), "SIGKILL");
      } catch {
        // Already gone.
      }
    }
  }
  try {
    process.kill(Number(id), "SIGKILL");
  } catch {
    // Already gone.
  }
}

export function writeIdentity(runDir, pid) {
  const described = describe(pid);
  if (!described) throw new Error(`cannot describe pid ${pid}`);
  writeFileSync(path.join(runDir, pidFileName), `${described.pid}\n`);
  writeFileSync(path.join(runDir, identityFileName), `${JSON.stringify(described)}\n`);
}

export function teardown(runDir) {
  const pidPath = path.join(runDir, pidFileName);
  const identityPath = path.join(runDir, identityFileName);
  let pidText = "";
  let identity = null;
  try {
    pidText = readFileSync(pidPath, "utf8").trim();
  } catch {
    return;
  }
  if (!isPositiveInt(pidText)) return;
  try {
    identity = JSON.parse(readFileSync(identityPath, "utf8"));
  } catch {
    return;
  }
  if (!identity || String(identity.pid) !== pidText) return;
  const current = describe(pidText);
  if (!current) {
    rmSync(pidPath, { force: true });
    rmSync(identityPath, { force: true });
    return;
  }
  if (current.starttime !== identity.starttime || current.cmdline !== identity.cmdline) return;
  killTree(pidText);
  if (!describe(pidText)) {
    rmSync(pidPath, { force: true });
    rmSync(identityPath, { force: true });
  }
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  const command = process.argv[2];
  if (command === "write-identity") writeIdentity(process.argv[3], process.argv[4]);
  else if (command === "kill-tree") killTree(process.argv[3]);
  else if (command === "teardown") teardown(process.argv[3]);
  else if (command === "alive") process.exit(isLive(process.argv[3]) ? 0 : 1);
}
