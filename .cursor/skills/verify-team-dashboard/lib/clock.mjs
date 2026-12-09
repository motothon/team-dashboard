/** Page prelude. Long timers and Date move only when the driver calls the hooks. */
export const clockSource = `(() => {
  const start = Date.now();
  let offset = 0;
  const realSetTimeout = window.setTimeout.bind(window);
  const realClearTimeout = window.clearTimeout.bind(window);
  const RealDate = Date;
  const timers = new Map();
  const log = [];
  let nextId = 1000000000;

  function virtualNow() {
    return start + offset;
  }

  function push(entry) {
    log.push({ ...entry, vt: virtualNow() });
  }

  function VirtualDate(...args) {
    const date = args.length === 0 ? new RealDate(virtualNow()) : new RealDate(...args);
    Object.setPrototypeOf(date, VirtualDate.prototype);
    return date;
  }
  VirtualDate.prototype = Object.create(RealDate.prototype);
  VirtualDate.prototype.constructor = VirtualDate;
  VirtualDate.now = () => virtualNow();
  VirtualDate.parse = RealDate.parse.bind(RealDate);
  VirtualDate.UTC = RealDate.UTC.bind(RealDate);
  Object.defineProperty(window, "Date", { configurable: true, writable: true, value: VirtualDate });

  function earliest() {
    let next = null;
    for (const timer of timers.values()) {
      if (!next || timer.fireAt < next.fireAt || (timer.fireAt === next.fireAt && timer.id < next.id)) {
        next = timer;
      }
    }
    return next;
  }

  function fireOne(timer) {
    timers.delete(timer.id);
    push({ op: "fire", id: timer.id, delay: timer.delay, fireAt: timer.fireAt });
    timer.fn(...timer.args);
  }

  function installTimeout(fn, delay, args) {
    const ms = Number(delay) || 0;
    if (typeof fn !== "function" || ms < 1000) return realSetTimeout(fn, delay, ...args);
    const id = nextId;
    nextId += 1;
    const fireAt = virtualNow() + ms;
    timers.set(id, { id, fn, args, delay: ms, fireAt });
    push({ op: "schedule", id, delay: ms, fireAt });
    return id;
  }

  Object.defineProperty(window, "setTimeout", {
    configurable: true,
    writable: true,
    value: (fn, delay, ...args) => installTimeout(fn, delay, args),
  });
  Object.defineProperty(window, "clearTimeout", {
    configurable: true,
    writable: true,
    value: (id) => {
      if (timers.has(id)) {
        timers.delete(id);
        push({ op: "cancel", id });
        return;
      }
      return realClearTimeout(id);
    },
  });

  const originalFetch = window.fetch.bind(window);
  window.fetch = (input, init = {}) => {
    const headers = new Headers(init && init.headers ? init.headers : undefined);
    headers.set("x-verify-vt", String(virtualNow()));
    headers.set("x-verify-phase", window.__phase || "");
    return originalFetch(input, { ...init, headers });
  };

  window.__clockStart = start;
  window.__phase = "";
  window.__vt = () => virtualNow();
  window.__timerLog = () => log.splice(0, log.length);
  window.__pending = () => [...timers.values()].map((timer) => ({
    id: timer.id,
    delay: timer.delay,
    fireAt: timer.fireAt,
  }));
  window.__setOffset = (ms) => {
    const target = start + ms;
    for (let guard = 0; guard < 100; guard += 1) {
      const next = earliest();
      if (!next || next.fireAt > target) break;
      offset = next.fireAt - start;
      fireOne(next);
    }
    offset = ms;
    return virtualNow();
  };
  window.__fireNext = () => {
    const next = earliest();
    if (!next) return null;
    offset = next.fireAt - start;
    const id = next.id;
    fireOne(next);
    return { id, vt: virtualNow() };
  };
  window.__setVis = (state) => {
    const hidden = state === "hidden";
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => state });
    Object.defineProperty(document, "hidden", { configurable: true, get: () => hidden });
    document.dispatchEvent(new Event("visibilitychange"));
  };
})();`;
