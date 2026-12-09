import { classifyReviewStatus, refreshIntervalMs } from "./checks.mjs";

/**
 * Synthetic GitHub payloads. The same seed yields the same rows.
 * `--open` and `--merged` change the counts. The default express shape is
 * 152 open (2 pages), 8 drafts, about 116 authors, and 100 closed of which 29 are merged.
 */

const PATTERNS = 8;

export function volumeFixture(options = {}) {
  const seed = options.seed ?? 1;
  const open = options.open ?? 152;
  const mergedShown = options.merged ?? 10;
  const express = open === 152 && mergedShown === 10 && options.closed == null;
  const closedCount = options.closed ?? (express ? 100 : Math.max(mergedShown, 0));
  const mergedInClosed = options.mergedInClosed ?? (express ? 29 : mergedShown);
  const drafts = options.drafts ?? (express ? 8 : 0);
  const authorSpace = express ? 116 : Math.max(1, Math.min(116, open));
  const draftIndexes = new Set();
  if (drafts > 0) {
    for (let index = 0; draftIndexes.size < drafts && index < open; index += 1) {
      if (index % 19 === 0) draftIndexes.add(index);
    }
  }

  const openRows = [];
  for (let index = 0; index < open; index += 1) {
    const number = index + 1;
    const author = `a${String((index + seed) % authorSpace).padStart(3, "0")}`;
    const reviews = reviewsForPattern(index % PATTERNS, number);
    openRows.push(row({
      number,
      title: `Open ${number}`,
      author,
      draft: draftIndexes.has(index),
      merged: false,
      reviews,
    }));
  }

  const closedRows = [];
  const mergedTotal = Math.min(mergedInClosed, closedCount);
  for (let index = 0; index < closedCount; index += 1) {
    const merged = index < mergedTotal;
    const number = 10_000 + index;
    closedRows.push(row({
      number,
      title: merged ? `Merged ${number}` : `Closed ${number}`,
      author: `a${String(index % authorSpace).padStart(3, "0")}`,
      draft: false,
      merged,
      reviews: [],
    }));
  }

  return pack(openRows, closedRows, mergedShown);
}

export function screenFixture() {
  const at = (id, reviewer, state, submittedAt) => ({ id, reviewer, state, submittedAt });
  const openRows = [
    row({
      number: 1,
      title: "Needs changes",
      author: "ada",
      reviews: [at(1, "gus", "CHANGES_REQUESTED", "2026-12-01T00:00:00Z")],
    }),
    row({
      number: 2,
      title: "Approved then comment",
      author: "ada",
      reviews: [
        at(1, "gus", "APPROVED", "2026-12-01T00:00:00Z"),
        at(2, "gus", "COMMENTED", "2026-12-02T00:00:00Z"),
      ],
    }),
    row({
      number: 3,
      title: "Changes then comment",
      author: "bea",
      reviews: [
        at(1, "gus", "CHANGES_REQUESTED", "2026-12-01T00:00:00Z"),
        at(2, "gus", "COMMENTED", "2026-12-02T00:00:00Z"),
      ],
    }),
    row({
      number: 4,
      title: "Approved",
      author: "bea",
      reviews: [at(1, "gus", "APPROVED", "2026-12-01T00:00:00Z")],
    }),
    row({ number: 5, title: "No review", author: "cara", reviews: [] }),
    row({
      number: 6,
      title: "Comment only",
      author: "cara",
      reviews: [at(1, "gus", "COMMENTED", "2026-12-01T00:00:00Z")],
    }),
    row({
      number: 7,
      title: "Changes then approve",
      author: "ada",
      reviews: [
        at(1, "gus", "CHANGES_REQUESTED", "2026-12-01T00:00:00Z"),
        at(2, "gus", "APPROVED", "2026-12-03T00:00:00Z"),
      ],
    }),
    row({
      number: 8,
      title: "Two reviewers",
      author: "ada",
      reviews: [
        at(1, "gus", "APPROVED", "2026-12-01T00:00:00Z"),
        at(2, "bea", "CHANGES_REQUESTED", "2026-12-02T00:00:00Z"),
      ],
    }),
  ];
  const closedRows = [
    row({ number: 101, title: "Merged cara", author: "cara", merged: true }),
    row({ number: 102, title: "Merged ada", author: "ada", merged: true }),
    row({ number: 103, title: "Merged unknown", author: "", merged: true }),
  ];
  return pack(openRows, closedRows, 10);
}

export function emptyFixture() {
  return pack([], [], 0);
}

function row(fields) {
  const reviews = fields.reviews ?? [];
  const merged = fields.merged === true;
  const item = {
    number: fields.number,
    title: fields.title,
    author: fields.author,
    draft: fields.draft === true,
    merged,
    state: merged ? "closed" : "open",
    reviews,
    createdAt: "2026-12-01T00:00:00Z",
    updatedAt: "2026-12-02T00:00:00Z",
  };
  item.status = classifyReviewStatus(item, reviews);
  item.url = `https://github.com/fixture/express/pull/${item.number}`;
  return item;
}

function reviewsForPattern(pattern, number) {
  const id = number * 10;
  const stamp = (day) => `2026-12-0${day}T00:00:00Z`;
  if (pattern === 0) return [];
  if (pattern === 1) return [review(id + 1, "rev-a", "APPROVED", stamp(1))];
  if (pattern === 2) return [review(id + 1, "rev-a", "CHANGES_REQUESTED", stamp(1))];
  if (pattern === 3) {
    return [
      review(id + 1, "rev-a", "APPROVED", stamp(1)),
      review(id + 2, "rev-a", "COMMENTED", stamp(2)),
    ];
  }
  if (pattern === 4) {
    return [
      review(id + 1, "rev-a", "CHANGES_REQUESTED", stamp(1)),
      review(id + 2, "rev-a", "COMMENTED", stamp(2)),
    ];
  }
  if (pattern === 5) {
    return [
      review(id + 1, "rev-a", "CHANGES_REQUESTED", stamp(1)),
      review(id + 2, "rev-a", "APPROVED", stamp(3)),
    ];
  }
  if (pattern === 6) return [review(id + 1, "rev-a", "COMMENTED", stamp(1))];
  return [
    review(id + 1, "rev-a", "APPROVED", stamp(1)),
    review(id + 2, "rev-b", "CHANGES_REQUESTED", stamp(2)),
  ];
}

function review(id, reviewer, state, submittedAt) {
  return { id, reviewer, state, submittedAt };
}

function pack(openRows, closedRows, mergedLimit) {
  const displayedMerged = [];
  for (const item of closedRows) {
    if (!item.merged) continue;
    if (openRows.some((open) => open.number === item.number)) continue;
    displayedMerged.push(item);
    if (displayedMerged.length >= mergedLimit) break;
  }
  const rows = [...openRows, ...displayedMerged];
  const openCount = openRows.length;
  return {
    openRows,
    closedRows,
    rows,
    openCount,
    mergedCount: displayedMerged.length,
    authorCount: new Set(openRows.map((item) => item.author)).size,
    draftCount: openRows.filter((item) => item.draft).length,
    intervalMs: refreshIntervalMs(openCount),
    openPages: Math.max(1, Math.ceil(openCount / 100)),
    closedPages: 1,
  };
}

export function apiPull(item) {
  return {
    number: item.number,
    title: item.title,
    html_url: item.url,
    user: item.author ? { login: item.author } : null,
    draft: item.draft,
    state: item.state,
    merged: item.merged,
    merged_at: item.merged ? item.updatedAt : null,
    created_at: item.createdAt,
    updated_at: item.updatedAt,
  };
}

export function apiReview(review) {
  return {
    id: review.id,
    user: { login: review.reviewer },
    state: review.state,
    submitted_at: review.submittedAt,
  };
}

export function responseFor(fixture, repository, url) {
  const parsed = parsePullUrl(url);
  if (!parsed || parsed.repository !== repository) return null;
  const origin = `https://api.github.com/repos/${repository}`;
  if (parsed.kind === "reviews") {
    const item = fixture.openRows.find((row) => row.number === parsed.number);
    return { status: 200, body: (item?.reviews ?? []).map(apiReview) };
  }
  const items = parsed.kind === "open" ? fixture.openRows : fixture.closedRows;
  const pages = chunk(items, 100);
  const page = parsed.page;
  const body = (pages[page - 1] ?? []).map(apiPull);
  let link = null;
  if (parsed.kind === "open" && page < pages.length) {
    link = `<${origin}/pulls?state=open&per_page=100&page=${page + 1}>; rel="next"`;
  }
  if (parsed.kind === "closed" && page < pages.length && fixture.mergedCount < 10) {
    link = `<${origin}/pulls?state=closed&sort=updated&direction=desc&per_page=100&page=${page + 1}>; rel="next"`;
  }
  return { status: 200, body, link };
}

function chunk(items, size) {
  if (items.length === 0) return [[]];
  const pages = [];
  for (let index = 0; index < items.length; index += size) pages.push(items.slice(index, index + size));
  return pages;
}

export function parsePullUrl(url) {
  const match = /^https:\/\/api\.github\.com\/repos\/([^/]+)\/([^/]+)\/pulls(?:\/(\d+)\/reviews)?(\?.*)?$/.exec(url);
  if (!match) return null;
  const repository = `${match[1]}/${match[2]}`;
  const query = new URL(url).searchParams;
  if (match[3]) return { repository, kind: "reviews", number: Number(match[3]), page: 1 };
  const state = query.get("state");
  return {
    repository,
    kind: state === "closed" ? "closed" : "open",
    page: Number(query.get("page") ?? "1"),
  };
}

function readFlag(name) {
  const index = process.argv.indexOf(name);
  if (index === -1) return null;
  return Number(process.argv[index + 1]);
}

if (process.argv[1] && process.argv[1].endsWith("fixtures.mjs")) {
  const open = readFlag("--open");
  const merged = readFlag("--merged");
  const fixture = volumeFixture({
    open: open ?? 152,
    merged: merged ?? 10,
    seed: 20261209,
  });
  const counts = {};
  for (const item of fixture.rows) counts[item.status] = (counts[item.status] ?? 0) + 1;
  console.log(JSON.stringify({
    open: fixture.openCount,
    merged: fixture.mergedCount,
    rows: fixture.rows.length,
    authors: fixture.authorCount,
    drafts: fixture.draftCount,
    intervalMs: fixture.intervalMs,
    gets: fixture.openPages + fixture.closedPages + fixture.openCount,
    statuses: counts,
  }, null, 2));
}
