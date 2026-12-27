/**
 * Ballinc — FotMob maç detayı proxy'si (Cloudflare Worker).
 *
 * Neden gerekli: FotMob tarayıcıya yalnızca maç listesi ucunda CORS izni
 * veriyor. Olay akışını ve istatistikleri taşıyan `matchDetails` ucu
 * tarayıcıdan doğrudan çağrılamıyor. Bu worker o çağrıyı sunucu tarafında
 * yapıp CORS başlığıyla geri veriyor.
 *
 * Bilerek DAR tutuldu — açık proxy'ye dönüşmemesi için:
 *   * Yalnızca sabit FotMob uçlarına gidiyor, hedef URL dışarıdan alınmıyor.
 *   * Bütün parametreler yalnızca rakamlardan oluşabiliyor.
 *   * Yalnızca izin verilen origin'lere CORS başlığı dönüyor.
 *   * Yanıt önbelleğe alınıyor; aynı maç için ardışık istekler FotMob'a
 *     ulaşmıyor. Bitmiş maçlar uzun süre önbellekte kalıyor (değişmiyorlar).
 *
 * Önbellek notu: Cloudflare'in Cache API'si `*.workers.dev` adreslerinde
 * çalışmıyor (sessizce hiçbir şey yapmıyor). Bu yüzden isolate ömrü boyunca
 * yaşayan basit bir bellek içi önbellek de var.
 */

const ALLOWED_ORIGINS = new Set([
  "https://ballinc.batuhanciftci.com",
  "https://b4tuh4nc.github.io",
]);

const DETAILS = "https://www.fotmob.com/api/data/matchDetails?matchId=";
const BY_DATE = "https://www.fotmob.com/api/data/matches?date=";
const IDDAA_EVENTS = "https://sportsbookv2.iddaa.com/sportsbook/events?st=1&type=0&version=0";
const IDDAA_CACHE = 300;    // İddaa bülteni 5 dk önbellek
const PUBLIC_LEAGUES = {
  EPL: 47,
  La_Liga: 87,
  Serie_A: 55,
  Bundesliga: 54,
  Ligue_1: 53,
  TSL: 71,
  Championship: 48,
  La_Liga_2: 140,
  Serie_B: 86,
  Bundesliga_2: 146,
  Ligue_2: 110,
  TFF_1: 165,
  UCL: 42,
  UEL: 73,
  UECL: 10216,
  NED: 57,
  POR: 61,
  BEL: 40,
  SCO: 64,
  GRE: 135,
  CZE: 122,
  DEN: 46,
  AUT: 38,
  SUI: 69,
  POL: 196,
  CRO: 252,
};

const LIVE_CACHE = 15;      // devam eden maç
const DETAIL_LIVE_CACHE = 15;
const DONE_CACHE = 21600;   // bitmiş maç
const TIMELINE_CACHE_VERSION = "v3";
const ESPN_DATE = "https://site.api.espn.com/apis/site/v2/sports/soccer";
const BBC_DATE = "https://web-cdn.api.bbci.co.uk/wc-poll-data/container/sport-data-scores-fixtures";
const ESPN_SLUGS = {
  47: "eng.1",
  87: "esp.1",
  55: "ita.1",
  54: "ger.1",
  53: "fra.1",
  71: "tur.1",
  48: "eng.2",
  140: "esp.2",
  86: "ita.2",
  146: "ger.2",
  110: "fra.2",
  165: "tur.2",
  42: "uefa.champions",
  73: "uefa.europa",
  10216: "uefa.europa.conf",
  57: "ned.1",
  61: "por.1",
  40: "bel.1",
  64: "sco.1",
  135: "gre.1",
  46: "den.1",
  38: "aut.1",
};

const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";

// Gösterilecek istatistikler ve Türkçe karşılıkları. Listede olmayan
// istatistik gösterilmiyor: FotMob 8 grup / ~40 satır veriyor, hepsini
// taşımanın anlamı yok.
const STAT_LABELS = {
  BallPossesion: "Topla oynama",
  expected_goals: "Beklenen gol (xG)",
  total_shots: "Toplam şut",
  ShotsOnTarget: "İsabetli şut",
  ShotsOffTarget: "İsabetsiz şut",
  big_chance: "Net fırsat",
  big_chance_missed_title: "Kaçan net fırsat",
  touches_opp_box: "Rakip ceza sahasında temas",
  accurate_passes: "İsabetli pas",
  corners: "Korner",
  fouls: "Faul",
  yellow_cards: "Sarı kart",
  red_cards: "Kırmızı kart",
  saves: "Kurtarış",
  offsides: "Ofsayt",
};

const memory = new Map();

function memoryGet(key) {
  const hit = memory.get(key);
  if (!hit) return null;
  if (Date.now() - hit.at > hit.ttl * 1000) {
    memory.delete(key);
    return null;
  }
  return hit.body;
}

function memorySet(key, body, ttl) {
  if (memory.size > 200) memory.delete(memory.keys().next().value);
  memory.set(key, { at: Date.now(), body, ttl });
}

function corsHeaders(origin) {
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "GET, OPTIONS",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
  };
}

function upstream(url) {
  return fetch(url, { headers: { "User-Agent": UA, Accept: "application/json" } });
}

export function buildLivePayload(date, leagueMatches) {
  return {
    leagues: leagueMatches.map(({ leagueId, matches }) => ({
      id: leagueId,
      matches,
    })),
  };
}

function isValidLeagueCode(code) {
  return /^[A-Za-z0-9_]+$/.test(code);
}

const TEAM_STOPWORDS = new Set([
  "fc", "fk", "sk", "sc", "cf", "ac", "as", "ssc", "us", "bk", "ik",
  "if", "sv", "vfb", "tsg", "rc", "cd", "ud", "sd", "rcd", "afc",
]);

function normalizeTeamName(value) {
  const ascii = String(value ?? "")
    .replace(/ı/g, "i")
    .replace(/İ/g, "i")
    .replace(/ğ/gi, "g")
    .replace(/ş/gi, "s")
    .replace(/ç/gi, "c")
    .replace(/ö/gi, "o")
    .replace(/ü/gi, "u")
    .replace(/ø/gi, "o")
    .replace(/æ/gi, "ae")
    .replace(/ß/g, "ss")
    .replace(/ł/gi, "l")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/munich/g, "munchen")
    .replace(/[^a-z0-9 ]+/g, " ");
  return ascii
    .split(/\s+/)
    .filter((token) => token && !TEAM_STOPWORDS.has(token))
    .join("");
}

function teamNamesMatch(fmTeam, espnNames) {
  const fmList = [fmTeam?.name, fmTeam?.shortName]
    .map(normalizeTeamName)
    .filter(Boolean);
  const esList = espnNames.map(normalizeTeamName).filter(Boolean);
  return fmList.some((a) => esList.some((b) => a === b || a.includes(b) || b.includes(a)));
}

export function espnStatusToLiveTime(status) {
  const type = status?.type ?? {};
  const typeName = String(type.name ?? "");
  const state = String(type.state ?? "");
  const completed = !!type.completed || state === "post"
    || typeName === "STATUS_FULL_TIME"
    || typeName === "STATUS_FINAL_AET"
    || typeName === "STATUS_FINAL_PEN";
  if (completed) return { short: "FT", maxTime: 90 };
  if (typeName === "STATUS_HALFTIME" || status?.displayClock === "HT") {
    return { short: "HT", maxTime: 45 };
  }
  const period = Number(status?.period) || 1;
  const maxTime = period === 1 ? 45 : period === 2 ? 90 : period === 3 ? 105 : 120;
  const clockText = String(status?.displayClock ?? "").trim();
  const addedMatch = /^(\d+)'\+(\d+)'?$/.exec(clockText);
  if (addedMatch) {
    const base = Number(addedMatch[1]);
    const added = Number(addedMatch[2]);
    return { short: String(base + added), maxTime: base };
  }
  const minuteMatch = /^(\d+)'?$/.exec(clockText);
  if (minuteMatch) {
    return { short: minuteMatch[1], maxTime };
  }
  if (Number.isFinite(status?.clock) && status.clock > 0) {
    return { short: String(Math.max(1, Math.ceil(status.clock / 60))), maxTime };
  }
  return { short: "", maxTime };
}

async function fetchEspnLeague(date, slug) {
  try {
    const response = await fetch(
      `${ESPN_DATE}/${slug}/scoreboard?dates=${date}&limit=100`,
      { headers: { "User-Agent": UA, Accept: "application/json" } },
    );
    if (!response.ok) return null;
    const payload = await response.json();
    const out = [];
    for (const event of payload.events ?? []) {
      const comp = event.competitions?.[0] ?? {};
      const competitors = comp.competitors ?? [];
      const home = competitors.find((c) => c.homeAway === "home");
      const away = competitors.find((c) => c.homeAway === "away");
      if (!home || !away) continue;
      const status = event.status ?? {};
      const type = status.type ?? {};
      const typeName = String(type.name ?? "");
      const state = String(type.state ?? "");
      const finished = !!type.completed || state === "post"
        || typeName === "STATUS_FULL_TIME"
        || typeName === "STATUS_FINAL_AET"
        || typeName === "STATUS_FINAL_PEN";
      const ongoing = !finished && (
        state === "in"
        || typeName === "STATUS_IN_PROGRESS"
        || typeName === "STATUS_HALFTIME"
        || typeName === "STATUS_END_PERIOD"
      );
      const started = finished || ongoing;
      const homeScore = home.score == null ? null : Number(home.score);
      const awayScore = away.score == null ? null : Number(away.score);
      const utcMs = Date.parse(event.date ?? "");
      out.push({
        homeNames: [home.team?.displayName, home.team?.shortDisplayName, home.team?.name],
        awayNames: [away.team?.displayName, away.team?.shortDisplayName, away.team?.name],
        utcMs: Number.isFinite(utcMs) ? utcMs : null,
        homeScore: Number.isFinite(homeScore) ? homeScore : null,
        awayScore: Number.isFinite(awayScore) ? awayScore : null,
        started,
        ongoing,
        finished,
        liveTime: started ? espnStatusToLiveTime(status) : null,
      });
    }
    return out;
  } catch {
    return null;
  }
}

function bbcStatusToLiveTime(event) {
  const status = String(event?.status ?? "");
  const period = String(event?.periodLabel?.value ?? "").trim();
  if (status === "PostEvent" || period === "FT") return { short: "FT", maxTime: 90 };
  if (period === "HT") return { short: "HT", maxTime: 45 };
  const addedMatch = /^(\d+)'\+(\d+)'?$/.exec(period);
  if (addedMatch) {
    const base = Number(addedMatch[1]);
    return { short: String(base + Number(addedMatch[2])), maxTime: base };
  }
  const minMatch = /^(\d+)'$/.exec(period);
  if (minMatch) {
    const minute = Number(minMatch[1]);
    return { short: String(minute), maxTime: minute <= 45 ? 45 : 90 };
  }
  return null;
}

async function fetchBbcDate(date) {
  const iso = `${date.slice(0, 4)}-${date.slice(4, 6)}-${date.slice(6, 8)}`;
  const url = `${BBC_DATE}?selectedEndDate=${iso}&selectedStartDate=${iso}`
    + `&todayDate=${iso}&urn=urn%3Abbc%3Asportsdata%3Afootball%3Atournament-collection%3Acollated&useSdApi=false`;
  try {
    const response = await fetch(url, {
      headers: { "User-Agent": UA, Accept: "application/json" },
    });
    if (!response.ok) return null;
    const payload = await response.json();
    const out = [];
    for (const group of payload.eventGroups ?? []) {
      for (const sec of group.secondaryGroups ?? []) {
        for (const event of sec.events ?? []) {
          const homeScore = event.home?.score == null ? null : Number(event.home.score);
          const awayScore = event.away?.score == null ? null : Number(event.away.score);
          if (!Number.isFinite(homeScore) || !Number.isFinite(awayScore)) continue;
          const finished = event.status === "PostEvent";
          const ongoing = event.status === "MidEvent";
          if (!finished && !ongoing) continue;
          const utcMs = Date.parse(event.date?.iso ?? event.startDateTime ?? "");
          out.push({
            homeNames: [event.home?.fullName, event.home?.shortName],
            awayNames: [event.away?.fullName, event.away?.shortName],
            utcMs: Number.isFinite(utcMs) ? utcMs : null,
            homeScore,
            awayScore,
            started: true,
            ongoing,
            finished,
            liveTime: bbcStatusToLiveTime(event),
          });
        }
      }
    }
    return out;
  } catch {
    return null;
  }
}

async function fetchPublicLive(
  date,
  leagueIds = Object.values(PUBLIC_LEAGUES),
  { liveOverlay = true } = {},
) {
  const year = Number(date.slice(0, 4));
  const month = Number(date.slice(4, 6));
  const startYear = month >= 7 ? year : year - 1;
  const season = `${startYear}/${startYear + 1}`;
  const out = [];
  let okCount = 0;
  const now = Date.now();
  // Cloudflare Workers ücretsiz planda istek başına 50 alt-istek (fetch)
  // sınırı var. 26 lig × (FotMob + ESPN) bu sınırı aşıp 502 üretmesin diye
  // ESPN canlı katmanını bütçe dahilinde açıyoruz (filtreli isteklerde tüm
  // ligler her zaman sığar).
  const espnBudget = liveOverlay ? Math.max(0, 44 - leagueIds.length - 2) : 0;
  let espnUsed = 0;
  const espnFor = new Map();
  for (const id of leagueIds) {
    if (ESPN_SLUGS[id] && espnUsed < espnBudget) {
      espnFor.set(id, ESPN_SLUGS[id]);
      espnUsed += 1;
    }
  }
  const needsBbc = liveOverlay && leagueIds.some((id) => !espnFor.has(id));
  const bbcEventsPromise = needsBbc ? fetchBbcDate(date) : Promise.resolve(null);
  await Promise.all(leagueIds.map(async (leagueId) => {
    const url = `https://www.fotmob.com/leagues/${leagueId}/overview?season=${encodeURIComponent(season)}`;
    const slug = espnFor.get(leagueId) ?? null;
    try {
      const [fmResult, espnEvents, bbcEvents] = await Promise.all([
        (async () => {
          const response = await fetch(url, {
            headers: { "User-Agent": UA, Accept: "text/html,application/xhtml+xml" },
          });
          if (!response.ok) return null;
          const html = await response.text();
          const match = html.match(/<script id="__NEXT_DATA__"[^>]*>(.*?)<\/script>/s);
          if (!match) return null;
          const payload = JSON.parse(match[1]);
          const fixtures = payload?.props?.pageProps?.fixtures?.allMatches;
          return Array.isArray(fixtures) ? fixtures : null;
        })(),
        slug ? fetchEspnLeague(date, slug) : Promise.resolve(null),
        !slug ? bbcEventsPromise : Promise.resolve(null),
      ]);
      if (!fmResult) return;
      okCount += 1;
      const matches = await Promise.all(fmResult.filter((item) =>
        String(item?.status?.utcTime ?? "").startsWith(
          `${date.slice(0, 4)}-${date.slice(4, 6)}-${date.slice(6, 8)}`
        )
      ).map(async (item) => {
        const fmUtcMs = Date.parse(item.status?.utcTime ?? "");
        const matchRealtime = (list) => list?.find((ev) =>
          teamNamesMatch(item.home, ev.homeNames)
          && teamNamesMatch(item.away, ev.awayNames)
          && (ev.utcMs === null || !Number.isFinite(fmUtcMs)
            || Math.abs(ev.utcMs - fmUtcMs) <= 30 * 60_000)
        ) ?? null;
        const realtimeMatch = matchRealtime(espnEvents) ?? matchRealtime(bbcEvents);

        let baseStatus = item.status ?? {};
        // ESPN/BBC'nin anlik skor vermedigi liglerde (ornegin CZE) mac penceresindeki
        // maclar 1 saatlik lig sayfasi onbellegi yerine 10 dk'lik mac sayfasindan
        // tazeleniyor.
        if (liveOverlay && !realtimeMatch && !baseStatus.finished && !baseStatus.cancelled
            && Number.isFinite(fmUtcMs) && fmUtcMs <= now
            && now - fmUtcMs <= 3.5 * 3600_000) {
          try {
            const page = await fetchMatchPage(item.id);
            if (page?.header?.status) {
              baseStatus = { ...baseStatus, ...page.header.status };
            }
          } catch {
            // Tek mac sayfasi hatasi gun listesini bozmasin.
          }
        }

        const scoreParts = /^(\d+)\s*-\s*(\d+)$/.exec(
          String(baseStatus.scoreStr ?? "").trim(),
        );
        let homeScore = scoreParts ? Number(scoreParts[1]) : item.home?.score;
        let awayScore = scoreParts ? Number(scoreParts[2]) : item.away?.score;
        let status = {
          ...baseStatus,
          started: baseStatus.started ?? !!baseStatus.ongoing,
          ongoing: baseStatus.ongoing ?? (
            !!baseStatus.started && !baseStatus.finished
          ),
        };

        if (realtimeMatch && realtimeMatch.started) {
          if (realtimeMatch.homeScore !== null && realtimeMatch.awayScore !== null) {
            homeScore = realtimeMatch.homeScore;
            awayScore = realtimeMatch.awayScore;
            status.scoreStr = `${homeScore} - ${awayScore}`;
          }
          status = {
            ...status,
            started: true,
            ongoing: realtimeMatch.ongoing,
            finished: realtimeMatch.finished,
            liveTime: realtimeMatch.liveTime ?? status.liveTime,
          };
        }

        return {
          id: item.id,
          home: homeScore != null ? { ...item.home, score: homeScore } : item.home,
          away: awayScore != null ? { ...item.away, score: awayScore } : item.away,
          status,
        };
      }));
      if (matches.length) out.push({ leagueId, matches });
    } catch {
      // Tek ligdeki erişim sorunu bütün canlı akışı öldürmesin.
    }
  }));
  return { payload: buildLivePayload(date, out), okCount };
}

/** Bitmiş maçlarda FotMob maç kimliği elimizde olmuyor: site yalnızca takım
    kimliklerini ve tarihi biliyor. Gün listesinden kimliği buluyoruz. */
async function resolveMatchId(date, home, away, leagueCode) {
  const response = await upstream(BY_DATE + date);
  if (response.ok) {
    const payload = await response.json();
    for (const group of payload.leagues ?? []) {
      for (const match of group.matches ?? []) {
        if (String(match.home?.id) === home && String(match.away?.id) === away) {
          return String(match.id);
        }
      }
    }
  }

  // MatchDetails ve günlük liste uçları bazen 401 dönebiliyor. Bitmiş maçın
  // kimliğini kaybetmemek için ilgili lig sayfasından fixture eşleştirmesi
  // yapıyoruz; yalnızca bir lig taranması gereksiz istekleri önlüyor.
  const leagueId = PUBLIC_LEAGUES[leagueCode];
  if (Number.isInteger(leagueId)) {
    const { payload: publicPayload } = await fetchPublicLive(
      date,
      [leagueId],
      { liveOverlay: false },
    );
    for (const group of publicPayload.leagues ?? []) {
      for (const match of group.matches ?? []) {
        if (String(match.home?.id) === home && String(match.away?.id) === away) {
          return String(match.id);
        }
      }
    }
  }
  return null;
}

/** Olay akışı. Skorları baştan (0-0) kronolojik olarak artırarak hesaplar;
    böylece canlı maçlarda gelecek olay eksikliği veya yanlış sıra skoru bozamaz. */
export function buildTimeline(events) {
  const sortedEvents = [...events].sort((a, b) => {
    const ma = Number(a.time) || 0;
    const mb = Number(b.time) || 0;
    if (ma !== mb) return ma - mb;
    const aa = Number(a.overloadTime) || 0;
    const ab = Number(b.overloadTime) || 0;
    return aa - ab;
  });

  let runningHome = 0;
  let runningAway = 0;
  const out = [];

  sortedEvents.forEach((e) => {
    const at = { m: e.time ?? null, add: e.overloadTime || 0 };
    const who = { home: !!e.isHome, name: e.nameStr ?? e.player?.name ?? "" };

    switch (e.type) {
      case "Goal": {
        // FotMob's isHome identifies the side credited with the goal, even
        // when the named player scored an own goal. Prefer its authoritative
        // post-goal score so same-minute events cannot display stale scores.
        const score = Array.isArray(e.newScore) && e.newScore.length >= 2
          && e.newScore.slice(0, 2).every(Number.isFinite)
          ? e.newScore.slice(0, 2) : null;
        if (score) [runningHome, runningAway] = score;
        else if (e.isHome) runningHome += 1;
        else runningAway += 1;
        out.push({
          ...at, ...who, t: "gol",
          own: !!e.ownGoal,
          pen: /penalty/i.test(e.goalDescription ?? ""),
          assist: e.assistStr ?? null,
          score: score ?? [runningHome, runningAway],
        });
        break;
      }
      case "Card":
        out.push({
          ...at, ...who, t: "kart",
          card: /yellowred/i.test(e.card ?? "") ? "ikinci"
            : /red/i.test(e.card ?? "") ? "kirmizi" : "sari",
        });
        break;
      case "Substitution":
        out.push({
          ...at, home: !!e.isHome, t: "degisiklik",
          in: e.swap?.[0]?.name ?? "",
          out: e.swap?.[1]?.name ?? "",
        });
        break;
      case "Half":
        if (Number.isFinite(e.homeScore) && Number.isFinite(e.awayScore)) {
          runningHome = e.homeScore;
          runningAway = e.awayScore;
        }
        out.push({
          m: e.time ?? null, t: "devre",
          label: e.halfStrShort ?? "",
          score: [runningHome, runningAway],
        });
        break;
      case "AddedTime":
        out.push({ m: e.time ?? null, t: "uzatma", mins: e.minutesAddedInput ?? null });
        break;
      case "VAR": {
        const decision = e.VAR?.decision ?? {};
        out.push({
          ...at, ...who, t: "var",
          pending: !!e.VAR?.pendingDecision,
          keys: decision.key ?? [],
          words: decision.value ?? [],
        });
        break;
      }
      default:
        break;
    }
  });
  return out;
}

/** Kadro. Ek istek gerektirmiyor: yanit zaten geliyordu, geciriyorduk.

    `lineupType` onemli: oynanmis macta "standard" (gercek 11), oynanmamista
    "predicted" ya da "lastStarting11" -- yani tahmin. Site bunu yaziyor ki
    kullanici tahmini kadroyu kesin sanmasin. */
function buildLineup(lineup) {
  if (!lineup) return null;

  const side = (team) => {
    if (!team) return null;
    // starters bazen satir satir dizi diziler halinde geliyor; duzlestiriliyor.
    const raw = team.starters ?? [];
    // FotMob dizilişi iki koordinat sisteminde veriyor: yatay saha ve dikey
    // saha. İkisi de geçiyor; site geniş ekranda yatayı, dar ekranda dikeyi
    // kullanıyor.
    const starters = (Array.isArray(raw[0]) ? raw.flat() : raw)
      .filter(Boolean)
      .map((p) => ({
        n: p.name ?? "",
        no: p.shirtNumber ?? null,
        cap: !!p.isCaptain,
        h: p.horizontalLayout
          ? { x: p.horizontalLayout.x, y: p.horizontalLayout.y } : null,
        v: p.verticalLayout
          ? { x: p.verticalLayout.x, y: p.verticalLayout.y } : null,
        // gol / asist / sarı kart — oyuncunun kendi kaydında geliyor
        ev: (p.performance?.events ?? []).map((e) => e.type).filter(Boolean),
      }));
    return {
      formation: team.formation ?? null,
      coach: team.coach?.name ?? null,
      starters,
      subs: (team.subs ?? []).filter(Boolean).map((p) => ({
        n: p.name ?? "", no: p.shirtNumber ?? null,
      })),
      out: (team.unavailable ?? []).filter(Boolean).map((p) => ({
        n: p.name ?? "",
        why: p.unavailability?.type ?? null,
        back: p.unavailability?.expectedReturn ?? null,
      })),
    };
  };

  const home = side(lineup.homeTeam);
  const away = side(lineup.awayTeam);
  if (!home && !away) return null;
  return { type: lineup.lineupType ?? null, home, away };
}

/** Karşılıklı geçmiş. Kadro gibi: yanıt zaten geliyordu, geçirmiyorduk.

    `finished` bayrağına güvenilmiyor -- bu uçta her zaman false dönüyor.
    Skorun varlığı maçın oynandığını gösteriyor. Özet de FotMob'un
    `summary` dizisinden alınmıyor: hangi sayının ev, hangisinin deplasman
    olduğu belgelenmemiş; maçlardan saymak hem doğrulanabilir hem de
    gösterilen listeyle tutarlı. */
function buildH2H(h2h, homeId) {
  const list = h2h?.matches ?? [];
  const played = [];
  for (const m of list) {
    const score = m.status?.scoreStr ?? "";
    const parts = /^(\d+)\s*-\s*(\d+)$/.exec(score.trim());
    if (!parts) continue;
    played.push({
      d: (m.time?.utcTime ?? m.status?.utcTime ?? "").slice(0, 10),
      h: m.home?.name ?? "",
      a: m.away?.name ?? "",
      hid: String(m.home?.id ?? ""),
      s: [Number(parts[1]), Number(parts[2])],
      c: m.league?.name ?? null,
    });
  }
  if (!played.length) return null;
  played.sort((x, y) => y.d.localeCompare(x.d));

  const recent = played.slice(0, 10);
  let w = 0, d = 0, l = 0;
  for (const m of recent) {
    const homeSide = m.hid === String(homeId);
    const own = homeSide ? m.s[0] : m.s[1];
    const other = homeSide ? m.s[1] : m.s[0];
    if (own > other) w += 1; else if (own === other) d += 1; else l += 1;
  }
  return { w, d, l, matches: recent };
}

function buildStats(periods) {
  const groups = periods?.All?.stats ?? [];
  const out = [];
  const seen = new Set();
  for (const group of groups) {
    for (const stat of group.stats ?? []) {
      const label = STAT_LABELS[stat.key];
      if (!label || seen.has(stat.key)) continue;
      const [home, away] = stat.stats ?? [];
      if (home === null || home === undefined || away === null || away === undefined) continue;
      seen.add(stat.key);
      out.push({ key: stat.key, label, home: String(home), away: String(away),
                 bar: stat.type === "graph" });
    }
  }
  return out;
}

export function buildCornerStats(periods) {
  const periodMap = periods || {};
  const getPair = (period) => {
    if (!period || typeof period !== "object") return null;
    for (const group of period.stats ?? []) {
      for (const stat of group.stats ?? []) {
        if (stat.key !== "corners") continue;
        const pair = stat.stats ?? [];
        if (pair.length !== 2 || pair[0] == null || pair[1] == null) return null;
        return [String(pair[0]), String(pair[1])];
      }
    }
    return null;
  };
  const findPeriod = (names) => {
    for (const [key, period] of Object.entries(periodMap)) {
      const normalized = String(key).toLowerCase().replace(/[^a-z0-9]/g, "");
      if (names.some((name) => normalized.includes(name))) {
        const pair = getPair(period);
        if (pair) return pair;
      }
    }
    return null;
  };

  return {
    all: findPeriod(["all", "total"]),
    first: findPeriod(["first", "1h", "1st"]),
  };
}

async function fetchMatchPage(matchId) {
  const response = await fetch(`https://www.fotmob.com/match/${matchId}`, {
    headers: {
      "User-Agent": UA,
      Accept: "text/html,application/xhtml+xml",
    },
  });
  if (!response.ok) return null;
  const html = await response.text();
  const nextData = html.match(/<script id="__NEXT_DATA__"[^>]*>(.*?)<\/script>/s);
  if (!nextData) return null;
  const pageProps = JSON.parse(nextData[1])?.props?.pageProps;
  if (!pageProps?.content) return null;
  return {
    content: pageProps.content,
    general: pageProps.general,
    header: pageProps.header,
  };
}

export function extractIddaaOdds(payload) {
  const out = [];
  for (const ev of payload?.data?.events ?? []) {
    const markets = ev.m ?? [];
    const readOutcomes = (m) => {
      const byNo = new Map();
      for (const outcome of m?.o ?? []) {
        const odd = Number(outcome.odd);
        if (Number.isFinite(odd) && odd >= 1.01) byNo.set(outcome.no, odd);
      }
      return byNo;
    };

    const m1x2 = markets.find((m) => m.t === 1 && m.st === 1);
    if (!m1x2) continue;
    const b1x2 = readOutcomes(m1x2);
    const o1 = b1x2.get(1), oX = b1x2.get(2), o2 = b1x2.get(3);
    if (!o1 || !oX || !o2) continue;

    let ou25 = null;
    const mOu25 = markets.find((m) => m.t === 2 && m.st === 101 && Number(m.sov) === 2.5);
    if (mOu25) {
      const b = readOutcomes(mOu25);
      const u = b.get(1), ov = b.get(2);
      if (u && ov) ou25 = [u, ov];
    }

    let btts = null;
    const mBtts = markets.find((m) => m.t === 2 && m.st === 89);
    if (mBtts) {
      const b = readOutcomes(mBtts);
      const yes = b.get(1), no = b.get(2);
      if (yes && no) btts = [yes, no];
    }

    out.push({
      h: ev.hn ?? "",
      a: ev.an ?? "",
      d: Number.isFinite(ev.d) ? ev.d : null,
      o: [o1, oX, o2],
      ou25,
      btts,
    });
  }
  return out;
}

export default {
  async fetch(request) {
    const origin = request.headers.get("Origin") ?? "";
    const allowed = ALLOWED_ORIGINS.has(origin)
      || /^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(origin);
    if (!allowed) return new Response("origin izinli değil", { status: 403 });

    const cors = corsHeaders(origin);
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: cors });
    }
    if (request.method !== "GET") {
      return new Response("yalnızca GET", { status: 405, headers: cors });
    }

    const params = new URL(request.url).searchParams;
    if (params.get("iddaa") === "1") {
      const key = "iddaa:v2";
      const cached = memoryGet(key);
      if (cached) {
        return new Response(cached, {
          headers: {
            "Content-Type": "application/json; charset=utf-8",
            "Cache-Control": `public, max-age=${IDDAA_CACHE}`,
            ...cors,
          },
        });
      }
      let response;
      try {
        response = await fetch(IDDAA_EVENTS, {
          headers: { "User-Agent": UA, Accept: "application/json" },
        });
      } catch {
        return new Response("İddaa bülteni alınamadı", { status: 502, headers: cors });
      }
      if (!response.ok) {
        return new Response(`İddaa kaynak hatası: ${response.status}`, {
          status: 502,
          headers: cors,
        });
      }
      const payload = await response.json();
      const body = JSON.stringify({
        source: "iddaa",
        updatedAt: Date.now(),
        events: extractIddaaOdds(payload),
      });
      memorySet(key, body, IDDAA_CACHE);
      return new Response(body, {
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "Cache-Control": `public, max-age=${IDDAA_CACHE}`,
          ...cors,
        },
      });
    }

    let matchId = params.get("matchId") ?? "";
    const date = params.get("date") ?? "";
    const home = params.get("home") ?? "";
    const away = params.get("away") ?? "";
    const leagueCode = params.get("league") ?? "";

    const num = (v, max) => new RegExp(`^\\d{1,${max}}$`).test(v);

    // GÜNLÜK CANLI / BİTEN SONUÇ LİSTESİ
    // Tarayıcı FotMob'un doğrudan liste ucunu CORS nedeniyle çağıramıyor.
    // Worker tarih listesini sunarken aynı CORS ve önbellek kurallarını uygular.
    if (!matchId && date && !home && !away) {
      if (!num(date, 8) || date.length !== 8) {
        return new Response("geçersiz tarih", { status: 400, headers: cors });
      }
      const requestedCodes = params.has("leagues")
        ? params.get("leagues").split(",").filter(Boolean)
        : null;
      if (requestedCodes?.some((code) => !isValidLeagueCode(code))) {
        return new Response("geçersiz lig", { status: 400, headers: cors });
      }
      const leagueIds = requestedCodes === null
        ? Object.values(PUBLIC_LEAGUES)
        : [...new Set(requestedCodes
            .map((code) => PUBLIC_LEAGUES[code])
            .filter(Number.isInteger))]
          .sort((a, b) => a - b);
      const key = `date:${date}:${requestedCodes === null ? "*" : leagueIds.join(",") || "none"}`;
      const cached = memoryGet(key);
      if (cached) {
        return new Response(cached, {
          headers: { "Content-Type": "application/json; charset=utf-8", ...cors },
        });
      }
      if (leagueIds.length === 0) {
        const body = JSON.stringify(buildLivePayload(date, []));
        memorySet(key, body, LIVE_CACHE);
        return new Response(body, {
          headers: { "Content-Type": "application/json; charset=utf-8", ...cors },
        });
      }
      const response = await upstream(BY_DATE + date);
      let body;
      if (response.ok) {
        body = await response.text();
      } else {
        const { payload: publicPayload, okCount } = await fetchPublicLive(date, leagueIds);
        if (okCount === 0) {
          const rejected = response.headers.get("x-mas-rejected");
          const reason = rejected ? ` (${rejected})` : "";
          return new Response(`FotMob kaynak hatası: ${response.status}${reason}`, {
            status: 502,
            headers: cors,
          });
        }
        body = JSON.stringify(publicPayload);
      }
      memorySet(key, body, LIVE_CACHE);
      return new Response(body, {
        headers: { "Content-Type": "application/json; charset=utf-8", ...cors },
      });
    }

    if (!num(matchId, 12)) {
      // Maç kimliği yoksa tarih + takım kimlikleriyle çözülüyor.
      if (!(num(date, 8) && date.length === 8 && num(home, 10) && num(away, 10))) {
        return new Response("geçersiz parametre", { status: 400, headers: cors });
      }
      if (leagueCode && !isValidLeagueCode(leagueCode)) {
        return new Response("geçersiz lig", { status: 400, headers: cors });
      }
      const key = `resolve:${date}:${home}:${away}:${leagueCode}`;
      matchId = memoryGet(key) ?? await resolveMatchId(date, home, away, leagueCode);
      if (!matchId) {
        return new Response("maç bulunamadı", { status: 404, headers: cors });
      }
      memorySet(key, matchId, DONE_CACHE);
    }

    const cached = memoryGet(`match:${matchId}`);
    if (cached) {
      return new Response(cached, {
        headers: { "Content-Type": "application/json; charset=utf-8", ...cors },
      });
    }

    const cache = caches.default;
    const cacheKey = new Request(
      `https://ballinc-proxy/${TIMELINE_CACHE_VERSION}/match/${matchId}`, request,
    );
    const hit = await cache.match(cacheKey);
    if (hit) {
      const copy = new Response(hit.body, hit);
      Object.entries(cors).forEach(([k, v]) => copy.headers.set(k, v));
      return copy;
    }

    const response = await upstream(DETAILS + matchId);
    let payload;
    if (response.ok) {
      payload = await response.json();
    } else {
      try {
        payload = await fetchMatchPage(matchId);
      } catch (error) {
        console.error("FotMob maç sayfası yedeği başarısız:", error);
      }
      if (!payload) {
        return new Response(`maç verisi alınamadı (API ${response.status})`, {
          status: 502,
          headers: cors,
        });
      }
    }

    // Sadece gereken alanlar geçiriliyor: 300 KB'lık yanıtın tamamını
    // taşımanın anlamı yok.
    const facts = payload?.content?.matchFacts ?? {};
    const events = facts.events?.events ?? [];
    const ongoing = !!facts.events?.ongoing;

    const goalEvents = events.filter((e) => e.type === "Goal");
    const goals = goalEvents.map((e) => ({
      name: e.nameStr ?? e.player?.name ?? "",
      minute: e.timeStr ?? e.time,
      home: !!e.isHome,
      own: !!e.ownGoal,
      penalty: /penalty/i.test(e.goalDescription ?? ""),
      assist: e.assistStr ?? null,
    }));

    // "YellowRed" ikinci sarıdan gelen kırmızı; o da kırmızı sayılıyor.
    const redCards = events
      .filter((e) => e.type === "Card" && /red/i.test(e.card ?? ""))
      .map((e) => ({
        name: e.nameStr ?? e.player?.name ?? "",
        minute: e.timeStr ?? e.time,
        home: !!e.isHome,
        second: /yellowred/i.test(e.card ?? ""),
      }));

    const body = JSON.stringify({
      matchId,
      ongoing,
      goals,
      redCards,
      timeline: buildTimeline(events),
      stats: buildStats(payload?.content?.stats?.Periods),
      cornerStats: buildCornerStats(payload?.content?.stats?.Periods),
      lineup: buildLineup(payload?.content?.lineup),
      h2h: buildH2H(payload?.content?.h2h,
                    payload?.general?.homeTeam?.id ?? payload?.header?.teams?.[0]?.id),
    });

    const ttl = ongoing ? DETAIL_LIVE_CACHE : DONE_CACHE;
    memorySet(`match:${matchId}`, body, ttl);

    const out = new Response(body, {
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": `public, max-age=${ttl}`,
        ...cors,
      },
    });
    await cache.put(cacheKey, out.clone());
    return out;
  },
};
