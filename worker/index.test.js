import assert from "node:assert/strict";
import test from "node:test";

import worker, { buildCornerStats, buildTimeline, espnStatusToLiveTime, extractIddaaOdds } from "./index.js";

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

test("mixed-case league codes are accepted in daily and detail resolution requests", async () => {
  const originalFetch = globalThis.fetch;
  const originalCaches = globalThis.caches;
  const requests = [];
  const html = `<script id="__NEXT_DATA__">${JSON.stringify({
    props: { pageProps: { fixtures: { allMatches: [{
      id: 7654399,
      home: { id: 8633, name: "Real Madrid" },
      away: { id: 8634, name: "Barcelona" },
      status: { utcTime: "2027-02-14T20:00:00.000Z", started: true, finished: true },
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
    requests.push(url);
    if (url.includes("/api/data/matches?date=") || url.includes("/api/data/matchDetails?matchId=")) {
      return new Response("unauthorized", { status: 401 });
    }
    if (url.startsWith("https://site.api.espn.com/") || url.startsWith("https://web-cdn.api.bbci.co.uk/")) {
      return new Response(JSON.stringify({ events: [], eventGroups: [] }), { status: 200 });
    }
    if (url.startsWith("https://www.fotmob.com/leagues/")) {
      return new Response(html, { status: 200 });
    }
    if (url === "https://www.fotmob.com/match/7654399") {
      return new Response(
        `<script id="__NEXT_DATA__">${JSON.stringify(page)}</script>`,
        { status: 200 },
      );
    }
    throw new Error(`unexpected request: ${url}`);
  };

  try {
    const daily = await worker.fetch(new Request(
      "https://worker.test/?date=20270214&leagues=EPL,La_Liga,Serie_A,Bundesliga,Ligue_1",
      { headers: { Origin: "http://localhost:8080" } },
    ));
    assert.equal(daily.status, 200);
    const dailyJson = await daily.json();
    assert.ok(dailyJson.leagues.length > 0);
    assert.ok(requests.some((u) => u.includes("/leagues/87/overview?season=2026%2F2027")));

    const detail = await worker.fetch(new Request(
      "https://worker.test/?date=20270214&home=8633&away=8634&league=La_Liga",
      { headers: { Origin: "http://localhost:8080" } },
    ));
    assert.equal(detail.status, 200);
    assert.equal((await detail.json()).matchId, "7654399");
  } finally {
    globalThis.fetch = originalFetch;
    if (originalCaches === undefined) delete globalThis.caches;
    else globalThis.caches = originalCaches;
  }
});

test("quiet day returns 200 empty leagues when league pages succeed without matches", async () => {
  const originalFetch = globalThis.fetch;
  const html = `<script id="__NEXT_DATA__">${JSON.stringify({
    props: { pageProps: { fixtures: { allMatches: [] } } },
  })}</script>`;
  globalThis.fetch = async (input) => {
    const url = String(input);
    if (url.includes("/api/data/matches?date=")) {
      return new Response("unauthorized", { status: 401 });
    }
    if (url.startsWith("https://site.api.espn.com/") || url.startsWith("https://web-cdn.api.bbci.co.uk/")) {
      return new Response(JSON.stringify({ events: [], eventGroups: [] }), { status: 200 });
    }
    if (url.startsWith("https://www.fotmob.com/leagues/")) {
      return new Response(html, { status: 200 });
    }
    throw new Error(`unexpected request: ${url}`);
  };

  try {
    const response = await worker.fetch(new Request(
      "https://worker.test/?date=20991229&leagues=TSL",
      { headers: { Origin: "http://localhost:8080" } },
    ));
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { leagues: [] });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("ESPN live scores override stale FotMob CDN league snapshots", async () => {
  const originalFetch = globalThis.fetch;
  const html = `<script id="__NEXT_DATA__">${JSON.stringify({
    props: { pageProps: { fixtures: { allMatches: [{
      id: 5749780,
      home: { id: 8524, name: "Atalanta", shortName: "Atalanta" },
      away: { id: 10233, name: "Genoa", shortName: "Genoa" },
      status: {
        utcTime: "2026-12-14T17:30:00.000Z",
        started: true,
        ongoing: true,
        finished: false,
        scoreStr: "1 - 0",
        liveTime: { short: "HT", maxTime: 45 },
      },
    }] } } },
  })}</script>`;
  const espn = {
    events: [{
      date: "2026-12-14T17:30Z",
      competitions: [{
        competitors: [
          { homeAway: "home", score: "3", team: { displayName: "Atalanta" } },
          { homeAway: "away", score: "0", team: { displayName: "Genoa" } },
        ],
      }],
      status: {
        displayClock: "90'+5'",
        period: 2,
        type: { name: "STATUS_FULL_TIME", state: "post", completed: true },
      },
    }],
  };
  globalThis.fetch = async (input) => {
    const url = String(input);
    if (url.includes("/api/data/matches?date=")) {
      return new Response("unauthorized", { status: 401 });
    }
    if (url.startsWith("https://www.fotmob.com/leagues/55/overview")) {
      return new Response(html, { status: 200 });
    }
    if (url.startsWith("https://site.api.espn.com/apis/site/v2/sports/soccer/ita.1/scoreboard")) {
      return new Response(JSON.stringify(espn), { status: 200 });
    }
    throw new Error(`unexpected request: ${url}`);
  };

  try {
    const response = await worker.fetch(new Request(
      "https://worker.test/?date=20261214&leagues=Serie_A",
      { headers: { Origin: "http://localhost:8080" } },
    ));
    assert.equal(response.status, 200);
    const payload = await response.json();
    const match = payload.leagues[0].matches[0];
    assert.equal(match.id, 5749780);
    assert.equal(match.home.score, 3);
    assert.equal(match.away.score, 0);
    assert.equal(match.status.finished, true);
    assert.equal(match.status.ongoing, false);
    assert.equal(match.status.liveTime.short, "FT");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("espnStatusToLiveTime converts added-time and halftime clocks", () => {
  assert.deepEqual(espnStatusToLiveTime({
    displayClock: "45'+2'",
    period: 1,
    type: { name: "STATUS_IN_PROGRESS", state: "in", completed: false },
  }), { short: "47", maxTime: 45 });
  assert.deepEqual(espnStatusToLiveTime({
    displayClock: "HT",
    period: 1,
    type: { name: "STATUS_HALFTIME", state: "in", completed: false },
  }), { short: "HT", maxTime: 45 });
});

test("BBC live scores override stale FotMob snapshots for non-ESPN leagues", async () => {
  const originalFetch = globalThis.fetch;
  const html = `<script id="__NEXT_DATA__">${JSON.stringify({
    props: { pageProps: { fixtures: { allMatches: [{
      id: 5804072,
      home: { id: 8028, name: "Piast Gliwice", shortName: "Piast Gliwice" },
      away: { id: 8021, name: "Zagłębie Lubin", shortName: "Zagłębie" },
      status: {
        utcTime: "2026-12-14T18:00:00.000Z",
        started: true,
        ongoing: true,
        finished: false,
        scoreStr: "0 - 0",
        liveTime: { short: "12", maxTime: 45 },
      },
    }] } } },
  })}</script>`;
  const bbc = {
    eventGroups: [{
      secondaryGroups: [{
        events: [{
          status: "MidEvent",
          periodLabel: { value: "71'" },
          date: { iso: "2026-12-14T18:00:00Z" },
          home: { fullName: "Piast Gliwice", shortName: "Piast Gliwice", score: "2" },
          away: { fullName: "Zagłębie Lubin", shortName: "Zagłębie Lubin", score: "0" },
        }],
      }],
    }],
  };
  globalThis.fetch = async (input) => {
    const url = String(input);
    if (url.includes("/api/data/matches?date=")) {
      return new Response("unauthorized", { status: 401 });
    }
    if (url.startsWith("https://www.fotmob.com/leagues/196/overview")) {
      return new Response(html, { status: 200 });
    }
    if (url.startsWith("https://web-cdn.api.bbci.co.uk/")) {
      return new Response(JSON.stringify(bbc), { status: 200 });
    }
    throw new Error(`unexpected request: ${url}`);
  };

  try {
    const response = await worker.fetch(new Request(
      "https://worker.test/?date=20261214&leagues=POL",
      { headers: { Origin: "http://localhost:8080" } },
    ));
    assert.equal(response.status, 200);
    const payload = await response.json();
    const match = payload.leagues[0].matches[0];
    assert.equal(match.home.score, 2);
    assert.equal(match.away.score, 0);
    assert.equal(match.status.ongoing, true);
    assert.equal(match.status.liveTime.short, "71");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("iddaa endpoint returns compact legal Turkish 1X2 odds", async () => {
  const originalFetch = globalThis.fetch;
  const sample = {
    data: {
      events: [
        {
          hn: "Kasımpaşa",
          an: "Fenerbahçe",
          d: 1797613200,
          m: [
            { t: 2, st: 101, o: [{ no: 1, odd: 1.5 }, { no: 2, odd: 2.1 }] },
            {
              t: 1,
              st: 1,
              o: [
                { no: 1, odd: 5.41, n: "1" },
                { no: 2, odd: 4.33, n: "0" },
                { no: 3, odd: 1.33, n: "2" },
              ],
            },
          ],
        },
        { hn: "No1X2", an: "Team", d: 1797613200, m: [] },
      ],
    },
  };
  assert.deepEqual(extractIddaaOdds(sample), [{
    h: "Kasımpaşa",
    a: "Fenerbahçe",
    d: 1797613200,
    o: [5.41, 4.33, 1.33],
  }]);

  globalThis.fetch = async (input) => {
    const url = String(input);
    if (url.startsWith("https://sportsbookv2.iddaa.com/")) {
      return new Response(JSON.stringify(sample), { status: 200 });
    }
    throw new Error(`unexpected request: ${url}`);
  };

  try {
    const response = await worker.fetch(new Request(
      "https://worker.test/?iddaa=1",
      { headers: { Origin: "http://localhost:8080" } },
    ));
    assert.equal(response.status, 200);
    const payload = await response.json();
    assert.equal(payload.source, "iddaa");
    assert.equal(payload.events.length, 1);
    assert.deepEqual(payload.events[0].o, [5.41, 4.33, 1.33]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
