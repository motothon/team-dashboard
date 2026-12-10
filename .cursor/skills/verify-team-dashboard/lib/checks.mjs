/** Pure judgments. The screen is compared with these, not with the app's modules. */

export const STATUSES = ["awaiting_review", "changes_requested", "approved", "merged"];

export const STATUS_LABELS = {
  awaiting_review: "レビュー待ち",
  changes_requested: "要修正",
  approved: "合格",
  merged: "マージ済み",
};

const DECISIVE = new Set(["APPROVED", "CHANGES_REQUESTED", "DISMISSED"]);

export function classifyReviewStatus(pullRequest, reviews) {
  if (pullRequest.merged) return "merged";
  const latest = new Map();
  for (const review of reviews ?? []) {
    if (!review.reviewer || !DECISIVE.has(review.state)) continue;
    const current = latest.get(review.reviewer);
    if (!current || compareReviews(review, current) > 0) latest.set(review.reviewer, review);
  }
  let approved = false;
  for (const review of latest.values()) {
    if (review.state === "CHANGES_REQUESTED") return "changes_requested";
    if (review.state === "APPROVED") approved = true;
  }
  return approved ? "approved" : "awaiting_review";
}

function compareReviews(a, b) {
  if (a.submittedAt !== b.submittedAt) {
    if (!a.submittedAt) return -1;
    if (!b.submittedAt) return 1;
    return a.submittedAt < b.submittedAt ? -1 : 1;
  }
  return a.id - b.id;
}

export function authorLabel(author) {
  return author ? author : "（作成者不明）";
}

/** Same count the screen shows: every loaded row, filter ignored. */
export function summarize(rows) {
  const statusCounts = new Map(STATUSES.map((status) => [status, 0]));
  const authorCounts = new Map();
  for (const row of rows) {
    const status = row.status ?? classifyReviewStatus(row, row.reviews);
    statusCounts.set(status, (statusCounts.get(status) ?? 0) + 1);
    authorCounts.set(row.author, (authorCounts.get(row.author) ?? 0) + 1);
  }
  const byAuthor = [...authorCounts.entries()]
    .map(([author, count]) => ({ author, count }))
    .sort((a, b) => b.count - a.count || a.author.localeCompare(b.author, "en"));
  return {
    total: rows.length,
    byStatus: STATUSES.map((status) => ({ status, count: statusCounts.get(status) ?? 0 })),
    byAuthor,
  };
}

export function intervalFromGets(gets) {
  return Math.max(1_800_000, (gets * 3_600_000) / 50);
}

export function delayFromObservation({ gets, hasUnfetched, resetAtMs, nowMs }) {
  if (hasUnfetched) {
    const untilReset = resetAtMs == null ? 0 : Math.max(0, resetAtMs - nowMs);
    return Math.max(1_800_000, untilReset);
  }
  return intervalFromGets(gets);
}

export function refreshIntervalMs(openCount) {
  const openPages = Math.max(1, Math.ceil(openCount / 100));
  const estimated = openPages + 2 + openCount;
  return Math.max(1_800_000, (estimated * 3_600_000) / 50);
}

/** Interval if merged rows were added into the open count. 152 + 10 → 11,952,000. */
export function intervalCountingMerged(openCount, mergedCount) {
  const openPages = Math.max(1, Math.ceil(openCount / 100));
  const estimated = openPages + 2 + openCount + mergedCount;
  return Math.max(1_800_000, (estimated * 3_600_000) / 50);
}

export function expectedGets(openPages, closedPages, openCount) {
  return openPages + closedPages + openCount;
}

export function chooseRealTargets(remaining, policy) {
  if (remaining >= policy.remainingBoth) return ["qs", "team-dashboard"];
  if (remaining >= policy.remainingTeamDashboardOnly) return ["team-dashboard"];
  return [];
}

export function verdictOf(checks) {
  if (checks.some((check) => check.result === "fail")) return "fail";
  if (checks.some((check) => check.result === "skipped")) return "incomplete";
  return "pass";
}

export function exitCode(verdict) {
  return verdict === "fail" ? 1 : 0;
}

export function check(id, result, fields) {
  return {
    id,
    result,
    expected: fields.expected ?? "",
    actual: fields.actual ?? "",
    evidence: fields.evidence ?? "",
    note: fields.note ?? "",
  };
}

function unique(values) {
  return new Set(values).size === values.length;
}

export function judgeColors(entries) {
  const byStatus = new Map();
  for (const entry of entries) {
    if (!byStatus.has(entry.status)) byStatus.set(entry.status, entry);
  }
  const missing = STATUSES.filter((status) => !byStatus.has(status));
  if (missing.length > 0) {
    return { ok: false, missing, colors: [], backgrounds: [] };
  }
  const colors = STATUSES.map((status) => byStatus.get(status).color);
  const backgrounds = STATUSES.map((status) => byStatus.get(status).backgroundColor);
  return {
    ok: unique(colors) && unique(backgrounds),
    missing,
    colors,
    backgrounds,
  };
}

export function judgeRows(rows, expectedByNumber) {
  const mismatches = [];
  for (const row of rows) {
    const expected = expectedByNumber.get(Number(row.number));
    if (expected !== row.status) {
      mismatches.push({ number: row.number, expected: expected ?? null, actual: row.status });
    }
  }
  return mismatches;
}

/** C04. Open rows and merged rows are both on screen, and the four labels differ. */
export function judgeC04(snapshot) {
  const colors = judgeColors(snapshot.labels ?? []);
  const statuses = new Set((snapshot.rows ?? []).map((row) => row.status));
  const hasMerged = statuses.has("merged");
  const hasOpen = [...statuses].some((status) => status !== "merged");
  const ok = colors.ok && hasMerged && hasOpen;
  return check("C04", ok ? "pass" : "fail", {
    expected: "開いているPRとマージ済みがあり、4状態の color と background-color がすべて異なる",
    actual: { hasOpen, hasMerged, colors: colors.colors, backgrounds: colors.backgrounds },
    evidence: snapshot.evidence ?? "",
  });
}

/** C06. A filter that matches nothing keeps the full summary and shows the empty line. */
export function judgeC06(snapshot) {
  const ok =
    snapshot.summaryPresent === true &&
    snapshot.summaryTotal === snapshot.expectedTotal &&
    snapshot.rowCount === 0 &&
    Boolean(snapshot.filterEmpty);
  return check("C06", ok ? "pass" : "fail", {
    expected: `${snapshot.expectedTotal} のまま、.pr-filter-empty が出る`,
    actual: {
      summaryPresent: snapshot.summaryPresent,
      summaryTotal: snapshot.summaryTotal,
      rowCount: snapshot.rowCount,
      filterEmpty: snapshot.filterEmpty,
    },
    evidence: snapshot.evidence ?? "",
  });
}

/** C11. The reserved delay is the open-only interval. */
export function judgeC11({ actual, expected, forbidden }) {
  const ok = actual === expected && actual !== forbidden;
  return check("C11", ok ? "pass" : "fail", {
    expected,
    actual,
    note: forbidden == null ? "" : `マージ済みを含めた値 ${forbidden} ではない`,
  });
}

const CLOSED_PAGES_RESERVED = 2;
const BUDGET_BAND = 1;

export function reservedBudgetGets(remaining, openPages, closedPages) {
  const fromReserve = remaining - openPages - CLOSED_PAGES_RESERVED;
  if (!Number.isInteger(closedPages)) return fromReserve;
  return Math.max(fromReserve, openPages + closedPages);
}

export function judgeC13({ targets, maxGetsPerDisplay }) {
  const rows = targets.map((target) => {
    const ceiling = target.remaining == null ? null : Math.max(target.remaining, 1);
    const within = ceiling == null || target.perDisplay <= ceiling;
    const pagesKnown = Number.isInteger(target.openPages)
      && Number.isInteger(target.closedPages)
      && Number.isInteger(target.openCount);
    const expected = target.remaining == null || !Number.isInteger(target.openPages)
      ? null
      : reservedBudgetGets(target.remaining, target.openPages, target.closedPages);
    const full = pagesKnown ? target.openPages + target.closedPages + target.openCount : null;
    const capped = expected != null && full != null && full > expected;
    const near = !capped || Math.abs(target.perDisplay - expected) <= BUDGET_BAND;
    return {
      name: target.name,
      perDisplay: target.perDisplay,
      remaining: target.remaining ?? null,
      openPages: target.openPages ?? null,
      ceiling,
      expected,
      band: capped ? BUDGET_BAND : null,
      within,
      near,
    };
  });
  const budgetOk = rows.every((row) => row.within && row.near);
  const capOk = maxGetsPerDisplay == null || rows.every((row) => row.perDisplay <= maxGetsPerDisplay);
  return check("C13", budgetOk && capOk ? "pass" : "fail", {
    expected: "GET <= max(R, 1)。上限に当たる表示は max(R - openPages - 2, openPages + closedPages) の ±1",
    actual: rows,
    note: maxGetsPerDisplay == null ? "" : `上限 ${maxGetsPerDisplay}`,
  });
}

export function judgeC14({ scenarios }) {
  const rows = scenarios.map((scenario) => ({
    ...scenario,
    ok: scenario.failureSeen === true
      && scenario.getsAfter === 0
      && scenario.gets <= Math.max(scenario.remaining, 1),
  }));
  return check("C14", rows.every((row) => row.ok) ? "pass" : "fail", {
    expected: 0,
    actual: rows,
  });
}

export function judgeC15({ qs, teamDashboard, express, budget }) {
  const realOk = qs <= budget && teamDashboard <= budget;
  const expressOver = express > budget;
  let result = "pass";
  if (!realOk) result = "fail";
  else if (expressOver) result = "known_gap";
  return check("C15", result, {
    expected: `qs と team-dashboard と express は ${budget} 以下。express が超えるときだけ known_gap`,
    actual: { qs, "team-dashboard": teamDashboard, express },
    note: expressOver ? "known_gap は express だけ" : "",
  });
}

/** C21. After a failed reload the error, list, summary, and timestamp stay. */
export function judgeC21(snapshot) {
  const kept =
    snapshot.kind === snapshot.expectedKind &&
    snapshot.summaryPresent === true &&
    snapshot.summaryTotal === snapshot.expectedTotal &&
    snapshot.updatedAt === snapshot.expectedUpdatedAt &&
    snapshot.filtersHidden === false &&
    snapshot.message.length > 0;
  const listOk =
    snapshot.rowCount > 0 || (snapshot.rowCount === 0 && Boolean(snapshot.filterEmpty));
  const ok = kept && listOk && snapshot.recovered === true && snapshot.delay === snapshot.expectedDelay;
  return check("C21", ok ? "pass" : "fail", {
    expected: {
      kind: snapshot.expectedKind,
      total: snapshot.expectedTotal,
      updatedAt: snapshot.expectedUpdatedAt,
      delay: snapshot.expectedDelay,
      recovered: true,
    },
    actual: {
      kind: snapshot.kind,
      summaryPresent: snapshot.summaryPresent,
      summaryTotal: snapshot.summaryTotal,
      updatedAt: snapshot.updatedAt,
      filtersHidden: snapshot.filtersHidden,
      rowCount: snapshot.rowCount,
      filterEmpty: snapshot.filterEmpty,
      delay: snapshot.delay,
      recovered: snapshot.recovered,
    },
    evidence: snapshot.evidence ?? "",
    note: snapshot.note ?? "",
  });
}
