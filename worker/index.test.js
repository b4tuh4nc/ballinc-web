import assert from "node:assert/strict";
import test from "node:test";

import worker, { buildCornerStats, buildTimeline } from "./index.js";

test("corner periods expose total and first-half values", () => {
  assert.deepEqual(buildCornerStats({
    All: { stats: [{ stats: [{ key: "corners", stats: ["7", "4"], type: "normal" }] }] },
    FirstHalf: { stats: [{ stats: [{ key: "corners", stats: ["3", "2"], type: "normal" }] }] },
  }), {
    all: ["7", "4"],
    first: ["3", "2"],
  });
});

test("match details fall back to the public match page when API is unauthorized", async () => {
  const originalFetch = globalThis.fetch;
  const originalCaches = globalThis.caches;
  const requests = [];
  const page = {
    props: {
      pageProps: {
        content: {
          matchFacts: { events: { ongoing: true, events: [] } },
          stats: {
            Periods: {
              All: { stats: [{ stats: [
                { key: "corners", stats: ["7", "4"], type: "normal" },
              ] }] },
            },
          },
        },
      },
    },
  };
  globalThis.caches = {
    default: { match: async () => null, put: async () => {} },
  };
  globalThis.fetch = async (input) => {
    const url = String(input);
    requests.push(url);
    if (url.includes("/api/data/matchDetails?matchId=")) {
      return new Response("unauthorized", { status: 401 });
    }
    if (url === "https://www.fotmob.com/match/7654321") {
      return new Response(
        `<script id="__NEXT_DATA__">${JSON.stringify(page)}</script>`,
        { status: 200 },
      );
    }
    throw new Error(`unexpected request: ${url}`);
  };

  try {
    const response = await worker.fetch(new Request(
      "https://worker.test/?matchId=7654321",
      { headers: { Origin: "http://localhost:8080" } },
    ));
    assert.equal(response.status, 200);
    const payload = await response.json();
    assert.equal(payload.ongoing, true);
    assert.deepEqual(payload.cornerStats, { all: ["7", "4"], first: null });
    assert.ok(requests.some((url) => url === "https://www.fotmob.com/match/7654321"));
  } finally {
    globalThis.fetch = originalFetch;
    if (originalCaches === undefined) delete globalThis.caches;
    else globalThis.caches = originalCaches;
  }
});

test("played match ID resolution falls back to the requested league page", async () => {
  const originalFetch = globalThis.fetch;
  const originalCaches = globalThis.caches;
  const html = `<script id="__NEXT_DATA__">${JSON.stringify({
    props: { pageProps: { fixtures: { allMatches: [{
      id: 7654322,
      home: { id: 8695, name: "Fenerbahçe" },
      away: { id: 9752, name: "Trabzonspor" },
      status: { utcTime: "2026-12-13T16:00:00.000Z", started: true, finished: true },
    }] } } },
  })}</script>`;
  const page = {
    props: { pageProps: { content: {
      matchFacts: { events: { ongoing: false, events: [] } },
      stats: { Periods: {} },
    } } },
  };
  globalThis.caches = {
    default: { match: async () => null, put: async () => {} },
  };
  globalThis.fetch = async (input) => {
    const url = String(input);
    if (url.includes("/api/data/matches?date=")) {
      return new Response("unauthorized", { status: 401 });
    }
    if (url === "https://www.fotmob.com/leagues/71/overview?season=2026%2F2027") {
      return new Response(html, { status: 200 });
    }
    if (url.includes("/api/data/matchDetails?matchId=7654322")) {
      return new Response("unauthorized", { status: 401 });
    }
    if (url === "https://www.fotmob.com/match/7654322") {
      return new Response(
        `<script id="__NEXT_DATA__">${JSON.stringify(page)}</script>`,
        { status: 200 },
      );
    }
    throw new Error(`unexpected request: ${url}`);
  };

  try {
    const response = await worker.fetch(new Request(
      "https://worker.test/?date=20261213&home=8695&away=9752&league=TSL",
      { headers: { Origin: "https://ballinc.batuhanciftci.com" } },
    ));
    assert.equal(response.status, 200);
    const payload = await response.json();
    assert.equal(payload.ongoing, false);
  } finally {
    globalThis.fetch = originalFetch;
    if (originalCaches === undefined) delete globalThis.caches;
    else globalThis.caches = originalCaches;
  }
});

test("daily fallback fetches only the requested league pages", async () => {
  const requests = [];
  const fixture = {
    id: 1,
    home: { id: 10, name: "Home" },
    away: { id: 20, name: "Away" },
    status: {
      utcTime: "2099-12-31T12:00:00.000Z",
      started: true,
      ongoing: true,
      scoreStr: "1 - 0",
    },
  };
  const html = `<script id="__NEXT_DATA__">${JSON.stringify({
    props: { pageProps: { fixtures: { allMatches: [fixture] } } },
  })}</script>`;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input) => {
    const url = String(input);
    requests.push(url);
    if (url.includes("/api/data/matches?date=")) {
      return new Response("unauthorized", { status: 401 });
    }
    return new Response(html, { status: 200 });
  };

  try {
    const response = await worker.fetch(new Request(
      "https://worker.test/?date=20991231&leagues=UECL",
      { headers: { Origin: "http://localhost:8080" } },
    ));
    assert.equal(response.status, 200);
    const payload = await response.json();
    assert.equal(payload.leagues[0].id, 10216);
    assert.equal(payload.leagues[0].matches[0].status.ongoing, true);
    assert.equal(
      requests.filter((url) => url.includes("/leagues/")).length,
      1,
    );
    assert.ok(requests.some((url) => url.includes("/leagues/10216/overview")));
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("empty daily league filter does not scrape every league", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => {
    throw new Error("unexpected upstream request");
  };

  try {
    const response = await worker.fetch(new Request(
      "https://worker.test/?date=20991230&leagues=",
      { headers: { Origin: "http://localhost:8080" } },
    ));
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { leagues: [] });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("own goals count for the side FotMob credits", () => {
  const timeline = buildTimeline([{
    type: "Goal",
    time: 27,
    isHome: true,
    ownGoal: true,
    nameStr: "Own-goal scorer",
    newScore: [0, 1],
  }]);

  assert.deepEqual(timeline[0].score, [0, 1]);
  assert.equal(timeline[0].home, true);
  assert.equal(timeline[0].own, true);
});

test("goal and half-time scores use FotMob's authoritative score", () => {
  const timeline = buildTimeline([
    { type: "Goal", time: 27, isHome: true, newScore: [1, 0] },
    { type: "Goal", time: 40, isHome: false, newScore: [1, 1] },
    { type: "Goal", time: 57, isHome: true, newScore: [2, 1] },
    { type: "Half", time: 45, halfStrShort: "HT", homeScore: 1, awayScore: 1 },
  ]);

  assert.deepEqual(
    timeline.filter((event) => event.t === "gol").map((event) => event.score),
    [[1, 0], [1, 1], [2, 1]],
  );
  assert.deepEqual(timeline.find((event) => event.t === "devre").score, [1, 1]);
});

test("goal score fallback does not invert an own goal", () => {
  const timeline = buildTimeline([
    { type: "Goal", time: 27, isHome: true, ownGoal: true },
    { type: "Goal", time: 40, isHome: false },
  ]);

  assert.deepEqual(timeline.map((event) => event.score), [[1, 0], [1, 1]]);
});
