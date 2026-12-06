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
const ESPN_DATE = "https://site.api.espn.com/apis/site/v2/sports/soccer";

const ESPN_LEAGUES = [
  ["eng.1", "EPL"],
  ["esp.1", "La_Liga"],
  ["ita.1", "Serie_A"],
  ["ger.1", "Bundesliga"],
  ["fra.1", "Ligue_1"],
  ["tur.1", "TSL"],
  ["ned.1", "NED"],
  ["por.1", "POR"],
  ["bel.1", "BEL"],
  ["sco.1", "SCO"],
  ["gre.1", "GRE"],
  ["cze.1", "CZE"],
  ["den.1", "DEN"],
  ["aut.1", "AUT"],
  ["sui.1", "SUI"],
  ["pol.1", "POL"],
  ["cro.1", "CRO"],
];

const LIVE_CACHE = 30;      // devam eden maç
const DONE_CACHE = 21600;   // bitmiş maç
const TIMELINE_CACHE_VERSION = "v2";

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

async function fetchEspnDate(date) {
  const matches = [];
  await Promise.all(ESPN_LEAGUES.map(async ([slug, league]) => {
    try {
      const response = await upstream(`${ESPN_DATE}/${slug}/scoreboard?dates=${date}&limit=1000`);
      if (!response.ok) return;
      const payload = await response.json();
      for (const event of payload.events ?? []) {
        const competition = (event.competitions ?? [])[0] ?? {};
        const competitors = competition.competitors ?? [];
        const home = competitors.find((item) => item.homeAway === "home");
        const away = competitors.find((item) => item.homeAway === "away");
        if (!home || !away) continue;
        const statusType = event.status?.type ?? {};
        const completed = !!statusType.completed
          || statusType.name === "STATUS_FULL_TIME";
        const ongoing = statusType.state === "in"
          || statusType.name === "STATUS_IN_PROGRESS";
        matches.push({
          id: String(event.id),
          source: "espn",
          league,
          status: {
            started: completed || ongoing,
            finished: completed,
            ongoing,
          },
          home: {
            id: String(home.team?.id ?? ""),
            name: home.team?.displayName ?? home.team?.name ?? "",
            score: home.score == null ? null : Number(home.score),
          },
          away: {
            id: String(away.team?.id ?? ""),
            name: away.team?.displayName ?? away.team?.name ?? "",
            score: away.score == null ? null : Number(away.score),
          },
        });
      }
    } catch {
      // Bir lig erişilemiyorsa diğer liglerin gün listesi eksik olmasın.
    }
  }));
  if (!matches.length) return null;
  return { leagues: [{ matches }] };
}

/** Bitmiş maçlarda FotMob maç kimliği elimizde olmuyor: site yalnızca takım
    kimliklerini ve tarihi biliyor. Gün listesinden kimliği buluyoruz. */
async function resolveMatchId(date, home, away) {
  const response = await upstream(BY_DATE + date);
  if (!response.ok) return null;
  const payload = await response.json();
  for (const league of payload.leagues ?? []) {
    for (const match of league.matches ?? []) {
      if (String(match.home?.id) === home && String(match.away?.id) === away) {
        return String(match.id);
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

export default {
  async fetch(request) {
    const origin = request.headers.get("Origin") ?? "";
    const allowed = ALLOWED_ORIGINS.has(origin) || /^http:\/\/localhost:\d+$/.test(origin);
    if (!allowed) return new Response("origin izinli değil", { status: 403 });

    const cors = corsHeaders(origin);
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: cors });
    }
    if (request.method !== "GET") {
      return new Response("yalnızca GET", { status: 405, headers: cors });
    }

    const params = new URL(request.url).searchParams;
    let matchId = params.get("matchId") ?? "";
    const date = params.get("date") ?? "";
    const home = params.get("home") ?? "";
    const away = params.get("away") ?? "";

    const num = (v, max) => new RegExp(`^\\d{1,${max}}$`).test(v);

    // GÜNLÜK CANLI / BİTEN SONUÇ LİSTESİ
    // Tarayıcı FotMob'un doğrudan liste ucunu CORS nedeniyle çağıramıyor.
    // Worker tarih listesini sunarken aynı CORS ve önbellek kurallarını uygular.
    if (!matchId && date && !home && !away) {
      if (!num(date, 8) || date.length !== 8) {
        return new Response("geçersiz tarih", { status: 400, headers: cors });
      }
      const key = `date:${date}`;
      const cached = memoryGet(key);
      if (cached) {
        return new Response(cached, {
          headers: { "Content-Type": "application/json; charset=utf-8", ...cors },
        });
      }
      const response = await upstream(BY_DATE + date);
      let body;
      if (response.ok) {
        body = await response.text();
      } else {
        const fallback = await fetchEspnDate(date);
        if (!fallback) {
          return new Response(`kaynak hatası: ${response.status}`, { status: 502, headers: cors });
        }
        body = JSON.stringify(fallback);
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
      const key = `resolve:${date}:${home}:${away}`;
      matchId = memoryGet(key) ?? await resolveMatchId(date, home, away);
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
    if (!response.ok) {
      return new Response(`kaynak hatası: ${response.status}`, { status: 502, headers: cors });
    }

    // Sadece gereken alanlar geçiriliyor: 300 KB'lık yanıtın tamamını
    // taşımanın anlamı yok.
    const payload = await response.json();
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
      lineup: buildLineup(payload?.content?.lineup),
      h2h: buildH2H(payload?.content?.h2h,
                    payload?.general?.homeTeam?.id ?? payload?.header?.teams?.[0]?.id),
    });

    const ttl = ongoing ? LIVE_CACHE : DONE_CACHE;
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
