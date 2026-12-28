/* Ballinc — statik ön yüz.
   Sunucu yok: pipeline'ın ürettiği data/*.json dosyalarını okuyup render eder.
   Yönlendirme hash tabanlı, böylece GitHub Pages'te ek ayar gerekmiyor. */

const SITE_TITLE = "Ballinc | Futbol Tahmin Programı";
function setPageTitle(label) {
  document.title = label ? `${label} · Ballinc` : SITE_TITLE;
}

/* TV yayın tekrarı tarzı lig geçiş animasyonu (broadcast stinger wipe). */
const LEAGUE_STINGER_COLORS = {
  EPL:          ["#3d195b", "#00ff87"],
  La_Liga:      ["#b81d24", "#ff6b57"],
  Serie_A:      ["#005fa3", "#4dc3ff"],
  Bundesliga:   ["#a80512", "#ff4d5a"],
  Ligue_1:      ["#0c234d", "#4f8cff"],
  TSL:          ["#a80f24", "#ff5263"],
  UCL:          ["#0e1e5b", "#59a8ff"],
  UEL:          ["#c94d0c", "#ff9e44"],
  UECL:         ["#0a7d3b", "#45f08d"],
  Championship: ["#0f2c6b", "#f5c518"],
  La_Liga_2:    ["#a82424", "#ffd166"],
  Serie_B:      ["#0a6e46", "#52e3a4"],
  Bundesliga_2: ["#9c1022", "#f0be3c"],
  Ligue_2:      ["#007a6b", "#4fffe3"],
  TFF_1:        ["#9e1124", "#f0be3c"],
};

const logoColorCache = new Map();

function rgbToHsl(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  if (d === 0) return [0, 0, l];
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) * 60;
  else if (max === g) h = ((b - r) / d + 2) * 60;
  else h = ((r - g) / d + 4) * 60;
  return [h, s, l];
}

function hslCss(h, s, l) {
  return `hsl(${Math.round(h)} ${Math.round(s * 100)}% ${Math.round(l * 100)}%)`;
}

function extractLogoColors(src) {
  if (!src) return Promise.resolve(null);
  if (logoColorCache.has(src)) return Promise.resolve(logoColorCache.get(src));
  return new Promise((resolve) => {
    const img = new Image();
    const timer = setTimeout(() => resolve(null), 160);
    img.onload = () => {
      clearTimeout(timer);
      try {
        const size = 28;
        const canvas = document.createElement("canvas");
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext("2d", { willReadFrequently: true });
        ctx.drawImage(img, 0, 0, size, size);
        const data = ctx.getImageData(0, 0, size, size).data;

        const bins = Array.from({ length: 12 }, () => ({ w: 0, hSin: 0, hCos: 0, s: 0, l: 0 }));
        let opaque = 0;
        let neutral = 0;
        for (let i = 0; i < data.length; i += 4) {
          const a = data[i + 3];
          if (a < 130) continue;
          opaque += 1;
          const [h, s, l] = rgbToHsl(data[i], data[i + 1], data[i + 2]);
          if (s < 0.22 || l < 0.1 || l > 0.92) {
            neutral += 1;
            continue;
          }
          const bIdx = Math.floor(((h + 15) % 360) / 30);
          const rad = (h * Math.PI) / 180;
          const wt = 0.5 + s;
          bins[bIdx].w += wt;
          bins[bIdx].hSin += Math.sin(rad) * wt;
          bins[bIdx].hCos += Math.cos(rad) * wt;
          bins[bIdx].s += s * wt;
          bins[bIdx].l += l * wt;
        }

        // Siyah-beyaz / ağırlıklı monokrom armalar (Beşiktaş, Juventus vb.)
        if (!opaque || neutral / opaque >= 0.72) {
          const mono = ["#14171e", "#e6ebf2"];
          logoColorCache.set(src, mono);
          resolve(mono);
          return;
        }

        const ranked = bins
          .filter((b) => b.w > 0)
          .map((b) => {
            const h = ((Math.atan2(b.hSin, b.hCos) * 180) / Math.PI + 360) % 360;
            return { w: b.w, h, s: b.s / b.w, l: b.l / b.w };
          })
          .sort((a, b) => b.w - a.w);

        const primary = ranked[0];
        if (!primary) {
          const mono = ["#14171e", "#e6ebf2"];
          logoColorCache.set(src, mono);
          resolve(mono);
          return;
        }

        const hueDist = (a, b) => Math.min(Math.abs(a - b), 360 - Math.abs(a - b));
        const secondary = ranked.find((b) => b !== primary && b.w >= primary.w * 0.24 && hueDist(b.h, primary.h) >= 35);

        const c1 = hslCss(primary.h, Math.min(0.85, Math.max(0.42, primary.s)), 0.26);
        const c2 = secondary
          ? hslCss(secondary.h, Math.min(0.95, Math.max(0.58, secondary.s)), 0.58)
          : hslCss(primary.h, Math.min(0.95, Math.max(0.55, primary.s)), 0.58);
        const pair = [c1, c2];
        logoColorCache.set(src, pair);
        resolve(pair);
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => { clearTimeout(timer); resolve(null); };
    img.src = src;
  });
}

let stingerTimer = null;
let matchClashSafety = null;
let pendingMatchOpen = null;
const matchClashCache = new Map();

function rememberMatchClash(matchId, info) {
  if (!matchId || !info?.homeId || !info?.awayId) return;
  matchClashCache.set(matchId, info);
}

function buildClashMarkup({ hSrc, aSrc, homeName = "", awayName = "", label = "", loading = false }) {
  const boltSvg = `<svg class="ls-clash-bolt" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
    <defs>
      <linearGradient id="lsBoltLine" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="var(--ls-h2)"/>
        <stop offset="35%" stop-color="#ffffff"/>
        <stop offset="65%" stop-color="#ffffff"/>
        <stop offset="100%" stop-color="var(--ls-a2)"/>
      </linearGradient>
    </defs>
    <polyline class="ls-bolt-glow" points="54,0 48.5,40 52.2,40 46.5,63 49.8,63 45.6,100"
      fill="none" stroke="url(#lsBoltLine)" stroke-width="10" vector-effect="non-scaling-stroke"
      stroke-linecap="round" stroke-linejoin="round" opacity=".38"/>
    <polyline class="ls-bolt-core" points="54,0 48.5,40 52.2,40 46.5,63 49.8,63 45.6,100"
      fill="none" stroke="url(#lsBoltLine)" stroke-width="2.8" vector-effect="non-scaling-stroke"
      stroke-linecap="round" stroke-linejoin="round"/>
  </svg>`;
  return `
    <div class="ls-clash ls-clash-l"></div>
    <div class="ls-clash ls-clash-r"></div>
    ${boltSvg}
    <div class="ls-emblem ls-vs-emblem">
      <div class="ls-vs-row">
        <div class="ls-side is-home">
          <div class="ls-logo-ring is-home">
            <img src="${esc(hSrc)}" alt="" decoding="async" onerror="this.onerror=null;this.src='${FALLBACK_CREST}'">
          </div>
          ${homeName ? `<span class="ls-side-name">${esc(homeName)}</span>` : ""}
        </div>
        <div class="ls-vs-center">
          <span class="ls-vs-badge">VS</span>
          ${label ? `<span class="ls-name ls-vs-label${loading ? " is-loading" : ""}">${esc(label)}</span>` : ""}
        </div>
        <div class="ls-side is-away">
          <div class="ls-logo-ring is-away">
            <img src="${esc(aSrc)}" alt="" decoding="async" onerror="this.onerror=null;this.src='${FALLBACK_CREST}'">
          </div>
          ${awayName ? `<span class="ls-side-name">${esc(awayName)}</span>` : ""}
        </div>
      </div>
    </div>`;
}

const MOTION_KEY = "ballinc_motion";
function isMotionEnabled() {
  return localStorage.getItem(MOTION_KEY) !== "0";
}
function syncMotionButton() {
  const on = isMotionEnabled();
  document.documentElement.dataset.motion = on ? "on" : "off";
  const btn = document.getElementById("motion-toggle");
  if (!btn) return;
  btn.classList.toggle("on", on);
  btn.setAttribute("aria-pressed", String(on));
  btn.title = on ? "Animasyonlar açık (kapatmak için dokun)" : "Animasyonlar kapalı (açmak için dokun)";
}
function toggleMotion() {
  const next = !isMotionEnabled();
  localStorage.setItem(MOTION_KEY, next ? "1" : "0");
  syncMotionButton();
  toast(next ? "Site animasyonları açıldı" : "Site animasyonları kapatıldı");
}

function openMatchClashLoader({ homeId, awayId, homeName = "", awayName = "" } = {}) {
  if (!homeId || !awayId || !isMotionEnabled()) {
    return false;
  }
  const hSrc = `assets/teams/${encodeURIComponent(homeId)}.png`;
  const aSrc = `assets/teams/${encodeURIComponent(awayId)}.png`;
  let hRaw = logoColorCache.get(hSrc) ?? ["#163868", "#5c9dfa"];
  let aRaw = logoColorCache.get(aSrc) ?? ["#6b161c", "#f04438"];

  document.getElementById("league-stinger")?.remove();
  clearTimeout(stingerTimer);
  clearTimeout(matchClashSafety);

  const elStinger = document.createElement("div");
  elStinger.id = "league-stinger";
  elStinger.className = "league-stinger is-vs is-loader phase-in";
  elStinger.setAttribute("role", "status");
  elStinger.setAttribute("aria-live", "polite");
  elStinger.dataset.openedAt = String(performance.now());

  const applyPairs = () => {
    const [[h1, h2], [a1, a2]] = resolveVsColors(hRaw, aRaw);
    elStinger.style.setProperty("--ls-h1", h1);
    elStinger.style.setProperty("--ls-h2", h2);
    elStinger.style.setProperty("--ls-a1", a1);
    elStinger.style.setProperty("--ls-a2", a2);
  };
  applyPairs();
  elStinger.innerHTML = buildClashMarkup({
    hSrc, aSrc, homeName, awayName, label: "Yükleniyor…", loading: true,
  });
  document.body.appendChild(elStinger);

  if (!logoColorCache.has(hSrc)) {
    extractLogoColors(hSrc).then((pair) => {
      if (pair && elStinger.isConnected) { hRaw = pair; applyPairs(); }
    });
  }
  if (!logoColorCache.has(aSrc)) {
    extractLogoColors(aSrc).then((pair) => {
      if (pair && elStinger.isConnected) { aRaw = pair; applyPairs(); }
    });
  }

  matchClashSafety = setTimeout(() => closeMatchClashLoader(), 6500);
  return true;
}

function closeMatchClashLoader() {
  clearTimeout(matchClashSafety);
  matchClashSafety = null;
  const elStinger = document.getElementById("league-stinger");
  if (!elStinger || !elStinger.classList.contains("is-loader") || elStinger.classList.contains("phase-out")) {
    return;
  }
  const openedAt = Number(elStinger.dataset.openedAt) || 0;
  // Çarpışma animasyonu en az 380ms görünsün ki çok hızlı yüklenen maçlarda göz kırpmasın
  const wait = Math.max(0, 380 - (performance.now() - openedAt));
  setTimeout(() => {
    if (!elStinger.isConnected) return;
    elStinger.classList.remove("phase-in");
    elStinger.classList.add("phase-out");
    stingerTimer = setTimeout(() => {
      elStinger.remove();
      stingerTimer = null;
    }, 360);
  }, wait);
}
function playLeagueStinger(code, { name = "", direction = 1, imgSrc = "", colors = null } = {}) {
  if ((!code && !imgSrc) || !isMotionEnabled()) {
    return Promise.resolve();
  }
  const isBrand = code === "__brand__";
  const cachedColors = colors ?? (imgSrc ? logoColorCache.get(imgSrc) : null);
  const [c1, c2] = cachedColors
    ?? (isBrand ? ["#084a31", "#35c98a"] : (LEAGUE_STINGER_COLORS[code] ?? ["#0b5d3f", "#35c98a"]));
  document.getElementById("league-stinger")?.remove();
  clearTimeout(stingerTimer);

  const elStinger = document.createElement("div");
  elStinger.id = "league-stinger";
  elStinger.className = `league-stinger ${direction < 0 ? "dir-l" : "dir-r"}`;
  elStinger.setAttribute("aria-hidden", "true");
  elStinger.style.setProperty("--ls-c1", c1);
  elStinger.style.setProperty("--ls-c2", c2);
  let logoHtml;
  if (imgSrc) {
    logoHtml = `<img src="${esc(imgSrc)}" alt="" decoding="async" onerror="this.onerror=null;this.src='${FALLBACK_CREST}'">`;
  } else if (isBrand) {
    logoHtml = `<img src="assets/logo-512.png" alt="" decoding="async" onerror="this.onerror=null;this.src='assets/logo.png'">`;
  } else {
    const enc = encodeURIComponent(code);
    logoHtml = `<img src="assets/leagues/${enc}-dark.png" alt="" decoding="async"
      onerror="this.onerror=null;this.src='assets/leagues/${enc}.png'">`;
  }
  elStinger.innerHTML = `
    <div class="ls-blade ls-blade-1"></div>
    <div class="ls-blade ls-blade-2"></div>
    <div class="ls-emblem">
      <div class="ls-logo-ring">${logoHtml}</div>
      ${name ? `<span class="ls-name">${esc(name)}</span>` : ""}
    </div>`;
  document.body.appendChild(elStinger);

  // Renk henüz önbellekte değilse animasyonu bekletmeden arka planda çıkarıp uygula
  if (!cachedColors && imgSrc) {
    extractLogoColors(imgSrc).then((pair) => {
      if (pair && elStinger.isConnected) {
        elStinger.style.setProperty("--ls-c1", pair[0]);
        elStinger.style.setProperty("--ls-c2", pair[1]);
      }
    });
  }

  stingerTimer = setTimeout(() => {
    elStinger.remove();
    stingerTimer = null;
  }, 840);

  // Şerit tam duraklama (hold) platosuna ulaştığında (~290ms) DOM değişimi yapılsın;
  // hareket sıfırken yapılan DOM güncellemesi gözle görülür takılma üretmez.
  return new Promise((resolve) => {
    setTimeout(() => requestAnimationFrame(() => resolve()), 290);
  });
}

function parseHue(css) {
  const m = /^hsl\(\s*(\d+)/.exec(String(css ?? ""));
  return m ? Number(m[1]) : null;
}

function resolveVsColors(hPair, aPair) {
  const [h1, h2] = hPair;
  let [a1, a2] = aPair;
  const hh = parseHue(h1);
  const ah = parseHue(a1);
  const bothMono = hh === null && ah === null;
  const hueDiff = hh !== null && ah !== null
    ? Math.min(Math.abs(hh - ah), 360 - Math.abs(hh - ah))
    : 180;

  if (bothMono) {
    // İki takım da siyah-beyaz/monokromsa: sol koyu siyah-gümüş, sağ soğuk çelik-buz beyazı
    return [[h1, h2], ["#283347", "#93c5fd"]];
  }
  if (hueDiff < 38) {
    // İki takım aynı renkteyse (örn. iki kırmızı / iki mavi):
    // deplasman kendi ikincil rengini taşısın; o da aynıysa şık deplasman kontrastı (koyu antrasit + altın)
    const a2h = parseHue(a2);
    const secDiff = a2h !== null && hh !== null
      ? Math.min(Math.abs(hh - a2h), 360 - Math.abs(hh - a2h))
      : 0;
    if (a2h !== null && secDiff >= 38) {
      a1 = hslCss(a2h, 0.62, 0.24);
      a2 = hslCss(a2h, 0.90, 0.58);
    } else {
      a1 = "#1b2230";
      a2 = "#f5c542";
    }
  }
  return [[h1, h2], [a1, a2]];
}

function playMatchStinger({ homeId, awayId, homeName = "", awayName = "", label = "", direction = 1 } = {}) {
  if (!homeId || !awayId || !isMotionEnabled()) {
    return Promise.resolve();
  }
  const hSrc = `assets/teams/${encodeURIComponent(homeId)}.png`;
  const aSrc = `assets/teams/${encodeURIComponent(awayId)}.png`;
  let hRaw = logoColorCache.get(hSrc) ?? ["#163868", "#5c9dfa"];
  let aRaw = logoColorCache.get(aSrc) ?? ["#6b161c", "#f04438"];

  document.getElementById("league-stinger")?.remove();
  clearTimeout(stingerTimer);

  const elStinger = document.createElement("div");
  elStinger.id = "league-stinger";
  elStinger.className = `league-stinger is-vs ${direction < 0 ? "dir-l" : "dir-r"}`;
  elStinger.setAttribute("aria-hidden", "true");

  const applyPairs = () => {
    const [[h1, h2], [a1, a2]] = resolveVsColors(hRaw, aRaw);
    elStinger.style.setProperty("--ls-h1", h1);
    elStinger.style.setProperty("--ls-h2", h2);
    elStinger.style.setProperty("--ls-a1", a1);
    elStinger.style.setProperty("--ls-a2", a2);
  };
  applyPairs();
  elStinger.innerHTML = buildClashMarkup({ hSrc, aSrc, homeName, awayName, label });
  document.body.appendChild(elStinger);

  if (!logoColorCache.has(hSrc)) {
    extractLogoColors(hSrc).then((pair) => {
      if (pair && elStinger.isConnected) { hRaw = pair; applyPairs(); }
    });
  }
  if (!logoColorCache.has(aSrc)) {
    extractLogoColors(aSrc).then((pair) => {
      if (pair && elStinger.isConnected) { aRaw = pair; applyPairs(); }
    });
  }

  stingerTimer = setTimeout(() => {
    elStinger.remove();
    stingerTimer = null;
  }, 840);

  return new Promise((resolve) => {
    setTimeout(() => requestAnimationFrame(() => resolve()), 290);
  });
}

const TZ = "Europe/Istanbul";
const cache = new Map();
const DOW = ["PAZ", "PTS", "SAL", "ÇAR", "PER", "CUM", "CTS"];
const STRIP_DAYS = 7;

// Emoji takvim, yanındaki ok düğmeleriyle uyumsuz duruyordu: kendi rengi var,
// platformdan platforma değişiyor ve küçük kalıyordu. Çizgi ikon currentColor
// kullanıyor, dolayısıyla temayla ve hover durumuyla birlikte değişiyor.
const CAL_ICON = `<svg viewBox="0 0 24 24" width="17" height="17" fill="none"
  stroke="currentColor" stroke-width="1.9" stroke-linecap="round" aria-hidden="true">
  <rect x="3" y="5" width="18" height="16" rx="2.5"/>
  <path d="M3 10h18M8 3v4M16 3v4"/></svg>`;

const SIDE_MARKETS = [
  { key: "over_2_5", title: "2.5 Alt / Üst",  labels: ["2.5 Alt", "2.5 Üst"], fills: ["draw", "yes"] },
  { key: "btts",     title: "Karşılıklı Gol", labels: ["Yok", "Var"],         fills: ["draw", "yes"] },
];

// ─── İlk Yarı Market Hesaplamaları ─────────────────────────────────────────
// Futbol istatistiğinde ilk yarı golleri toplam golün ~%45'ini oluşturur.
// Bu oran Poisson bağımsızlığı sayesinde analitik olarak kesin hesaplanabilir.

/** Poisson olasılığı: P(X=k | λ) */
function poisson(lambda, k) {
  if (lambda <= 0) return k === 0 ? 1 : 0;
  let p = Math.exp(-lambda);
  for (let i = 0; i < k; i++) p = p * lambda / (i + 1);
  return p;
}

/** İlk yarı + ikinci yarı marketlerini hesaplar.
    lambdas: [λ_home_total, λ_away_total]
    Döner: { ht1x2, ht_over_1_5, htft } */
function computeHTMarkets(lambdas) {
  if (!lambdas || lambdas.length < 2) return null;
  const [lhT, laT] = lambdas;
  // İY gol beklentisi toplam λ'nın %45'i
  const lhH = lhT * 0.45;
  const laH = laT * 0.45;
  // 2Y gol beklentisi toplam λ'nın %55'i
  const lh2 = lhT * 0.55;
  const la2 = laT * 0.55;

  // İY 1X2
  let pHT1 = 0, pHTX = 0, pHT2 = 0;
  for (let h = 0; h <= 8; h++) {
    for (let a = 0; a <= 8; a++) {
      const p = poisson(lhH, h) * poisson(laH, a);
      if (h > a) pHT1 += p;
      else if (h === a) pHTX += p;
      else pHT2 += p;
    }
  }
  // Normalize
  const sumHT = pHT1 + pHTX + pHT2;
  pHT1 /= sumHT; pHTX /= sumHT; pHT2 /= sumHT;

  // İY 1.5 Alt/Üst
  const pHT_under1_5 = poisson(lhH, 0) * poisson(laH, 0)
    + poisson(lhH, 1) * poisson(laH, 0)
    + poisson(lhH, 0) * poisson(laH, 1);
  const pHT_over1_5 = 1 - pHT_under1_5;

  // İY/MS (9 kombinasyon): "1/1", "1/X", "1/2", "X/1", "X/X", "X/2", "2/1", "2/X", "2/2"
  // İY ve MS sonuçları bağımsız değil ama yaklaşım: İY gol dağılımından MS gol dağılımını
  // İY + 2Y gol ekleyerek üret
  const HTFT_LABELS = ["1/1","1/X","1/2","X/1","X/X","X/2","2/1","2/X","2/2"];
  const htft = new Array(9).fill(0);
  for (let hH = 0; hH <= 6; hH++) {
    for (let aH = 0; aH <= 6; aH++) {
      const pH = poisson(lhH, hH) * poisson(laH, aH);
      if (pH < 1e-8) continue;
      const htRes = hH > aH ? 0 : hH === aH ? 1 : 2;
      for (let h2 = 0; h2 <= 6; h2++) {
        for (let a2 = 0; a2 <= 6; a2++) {
          const p2 = poisson(lh2, h2) * poisson(la2, a2);
          if (p2 < 1e-8) continue;
          const ftH = hH + h2, ftA = aH + a2;
          const ftRes = ftH > ftA ? 0 : ftH === ftA ? 1 : 2;
          htft[htRes * 3 + ftRes] += pH * p2;
        }
      }
    }
  }
  // Normalize
  const sumHF = htft.reduce((a, b) => a + b, 0);
  const htftNorm = htft.map(v => v / sumHF);

  return {
    ht1x2: [pHT1, pHTX, pHT2],
    ht_over_1_5: [pHT_under1_5, pHT_over1_5],
    htft: htftNorm,
    htftLabels: HTFT_LABELS,
  };
}

/** Poisson dağılımında X > line olasılığı (ör. 8.5 üst → P(X >= 9)). */
function poissonOver(lambda, line) {
  if (!Number.isFinite(lambda) || lambda <= 0) return 0;
  const maxUnder = Math.floor(line);
  let under = 0;
  for (let k = 0; k <= maxUnder; k++) under += poisson(lambda, k);
  return Math.max(0, Math.min(1, 1 - under));
}

/** Takımların son 10 maç korner ortalamalarından toplam, ilk yarı ve
    takım bazlı korner olasılıklarını hesaplar. */
function computeCornerMarkets(match) {
  const hs = match?.home?.stats ?? {};
  const as = match?.away?.stats ?? {};
  const home = Number.isFinite(hs.corners) ? hs.corners : null;
  const away = Number.isFinite(as.corners) ? as.corners : null;
  const htHome = Number.isFinite(hs.ht_corners) ? hs.ht_corners : null;
  const htAway = Number.isFinite(as.ht_corners) ? as.ht_corners : null;
  if (home == null && away == null && htHome == null && htAway == null) return null;

  const total = home != null && away != null ? home + away : null;
  const htTotal = htHome != null && htAway != null ? htHome + htAway : null;

  // Korner yarışı: kim daha çok korner kullanır (bağımsız Poisson)
  let race = null;
  if (home != null && away != null) {
    let pH = 0, pD = 0, pA = 0;
    for (let h = 0; h <= 22; h++) {
      const ph = poisson(home, h);
      if (ph < 1e-8) continue;
      for (let a = 0; a <= 22; a++) {
        const p = ph * poisson(away, a);
        if (h > a) pH += p;
        else if (h === a) pD += p;
        else pA += p;
      }
    }
    const sum = pH + pD + pA || 1;
    race = [pH / sum, pD / sum, pA / sum];
  }

  const totalLines = [7.5, 8.5, 9.5, 10.5, 11.5, 12.5];
  const htLines = [3.5, 4.5, 5.5];
  const teamLines = [3.5, 4.5, 5.5, 6.5];

  const closestLine = (val, lines) =>
    val == null ? lines[1] : lines.reduce((best, l) =>
      Math.abs(l - val) < Math.abs(best - val) ? l : best, lines[0]);

  return {
    home, away, total,
    htHome, htAway, htTotal,
    race,
    totalLines,
    defaultTotalLine: closestLine(total, totalLines),
    htLines,
    defaultHtLine: closestLine(htTotal, htLines),
    teamLines,
    defaultHomeLine: closestLine(home, teamLines),
    defaultAwayLine: closestLine(away, teamLines),
  };
}

const COMPARE_ROWS = [
  { label: "Elo", pick: (t) => t.elo },
  { label: "Attığı gol", pick: (t) => t.stats?.gf },
  { label: "Yediği gol", pick: (t) => t.stats?.ga },
  { label: "Ürettiği xG", pick: (t) => t.stats?.xgf },
  { label: "Yediği xG", pick: (t) => t.stats?.xga },
  { label: "Korner ort.", pick: (t) => t.stats?.corners },
  { label: "İY korner", pick: (t) => t.stats?.ht_corners },
  { label: "Puan ort.", pick: (t) => t.stats?.pts },
];

// ─── Yardımcılar ───────────────────────────────────────────────────────────

const el = document.getElementById.bind(document);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const pct = (p) => Math.round(p * 100);
const clamp = (v, lo, hi) => Math.max(lo, Math.min(v, hi));

async function getJSON(path) {
  if (cache.has(path)) return cache.get(path);
  const promise = (async () => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8_000);
    try {
      const response = await fetch(`data/${path}`, {
        cache: "no-cache",
        signal: controller.signal,
      });
      if (!response.ok) throw new Error(`${path}: HTTP ${response.status}`);
      return await response.json();
    } catch (error) {
      cache.delete(path);
      throw error;
    } finally {
      clearTimeout(timeout);
    }
  })();
  cache.set(path, promise);
  return promise;
}

const timeIn = (iso) => new Date(iso).toLocaleTimeString("tr-TR", {
  timeZone: TZ, hour: "2-digit", minute: "2-digit",
});

const dayKey = (iso) => new Date(iso).toLocaleDateString("sv-SE", { timeZone: TZ });
const todayKey = () => new Date().toLocaleDateString("sv-SE", { timeZone: TZ });

/** Gün anahtarını (YYYY-MM-DD) saat diliminden bağımsız çözer.
    Öğlen UTC alınıyor ki hiçbir zaman diliminde gün kaymasın. */
const keyDate = (key) => new Date(`${key}T12:00:00Z`);

function dayLabel(iso) {
  const key = dayKey(iso);
  const tomorrow = new Date(Date.now() + 864e5).toLocaleDateString("sv-SE", { timeZone: TZ });
  if (key === todayKey()) return "Bugün";
  if (key === tomorrow) return "Yarın";
  return new Date(iso).toLocaleDateString("tr-TR", {
    timeZone: TZ, weekday: "long", day: "numeric", month: "long",
  });
}

function shiftKey(key, days) {
  const d = keyDate(key);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

const FALLBACK_CREST =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'%3E" +
  "%3Ccircle cx='12' cy='12' r='9' fill='none' stroke='%23999' stroke-width='1.5'/%3E%3C/svg%3E";

const crest = (id, extra = "") =>
  `<img class="crest ${extra}" src="assets/teams/${encodeURIComponent(id)}.png" alt=""
        loading="lazy" onerror="this.onerror=null;this.src='${FALLBACK_CREST}'">`;

const leagueLogo = (code) => `
  <img class="logo-light" src="assets/leagues/${encodeURIComponent(code)}.png" alt="" loading="lazy"
       onerror="this.style.display='none'">
  <img class="logo-dark" src="assets/leagues/${encodeURIComponent(code)}-dark.png" alt="" loading="lazy"
       onerror="this.style.display='none'">`;

function reliability(metrics, key) {
  const m = metrics?.[key];
  return m ? { reliable: m.reliable, skill: m.skill, n: m.n } : null;
}

// ─── Maç satırı ────────────────────────────────────────────────────────────

/* Beraberlik hiçbir maçta en olası sonuç çıkmıyor: iki gol beklentisinden
   kurulan Poisson matrisinde beraberlik olasılığı %33'ü aşamıyor. Bu yüzden
   X kutusu hiç vurgulanmıyordu ve beraberliğe açık maçlar diğerlerinden
   ayırt edilemiyordu.

   Eşik ölçümle seçildi: beraberlik olasılığı %27'yi geçen maçlarda (maçların
   dörtte biri) gerçek beraberlik oranı %28.7 — taban %25.2'nin belirgin
   üstünde. Yani vurgu boş bir uyarı değil. */
const DRAW_ALERT = 0.27;

/* Ev ve deplasman olasılığı bu kadar yakınsa birini "favori" diye
   işaretlemek uydurma olur. Başakşehir–Galatasaray'da model %37.3'e %36.7
   demişti ve satır Başakşehir'i favori gösteriyordu; aradaki fark yarım
   puan. Maçların %8'i bu durumda. */
const TOSS_UP = 0.04;

function oddsCells(match) {
  const p = match.markets.result;
  const labels = ["1", "X", "2"];
  const tossUp = Math.abs(p[0] - p[2]) < TOSS_UP;
  const drawish = p[1] >= DRAW_ALERT;
  const best = p.indexOf(Math.max(...p));
  const tone = tossUp ? "toss" : (best === 0 ? "home" : best === 2 ? "away" : "draw");
  const favTeam = best === 0 ? match.home : match.away;
  const tip = `1: %${pct(p[0])} · X: %${pct(p[1])} · 2: %${pct(p[2])}` +
    (tossUp ? " (Başabaş)" : drawish ? " (Beraberliğe açık)" : "");

  const visual = tossUp
    ? `<span class="mc-duo">${crest(match.home.id, "mc-crest")}${crest(match.away.id, "mc-crest")}</span>`
    : crest(favTeam.id, "mc-crest");

  const labelHtml = tossUp
    ? `<span class="mc-name">Başabaş</span>`
    : `<span class="mc-name">${esc(favTeam.name)}</span>`;

  const valueHtml = tossUp
    ? `<span class="mc-pct">%${pct(p[0])}<i>/</i>%${pct(p[2])}</span>`
    : `<span class="mc-pct">%${pct(p[best])}</span>`;

  const drawTag = drawish && !tossUp
    ? `<span class="mc-draw" title="Beraberlik ihtimali yüksek">X %${pct(p[1])}</span>`
    : "";

  return `<div class="mc-card is-${tone}" title="${tip}">
    <div class="mc-top">
      ${visual}
      ${labelHtml}
      ${drawTag}
      ${valueHtml}
    </div>
    <div class="mc-bar" aria-hidden="true">
      <span class="mc-seg is-h" style="width:${(p[0] * 100).toFixed(1)}%"></span>
      <span class="mc-seg is-d${drawish ? " is-drawish" : ""}" style="width:${(p[1] * 100).toFixed(1)}%"></span>
      <span class="mc-seg is-a" style="width:${(p[2] * 100).toFixed(1)}%"></span>
    </div>
  </div>`;
}

/* Alt/Üst ve KG seçimleri maçın ana sonucuyla BİRLİKTE tutarlı olmalı.
   Eskiden her market kendi başına en olasısına göre gösteriliyordu ve
   maçların %23'ünde imkânsız bir üçlü çıkıyordu — en sık "1 / 2.5 Alt /
   KG Var": iki takım da gol atmış ve toplam 2'yi geçmemişse skor zorunlu
   olarak 1-1'dir, yani beraberlik.

   Doğrusu ortak dağılımdan seçmek; bunu boru hattı yapıyor ve `scenario`
   alanında gönderiyor (bkz. pipeline/model.py). Alan yoksa (veri henüz
   yenilenmemişse) eski davranışa düşülüyor. Ölçümde senaryo ana sonucu hiç
   değiştirmiyor, yalnızca yanındaki iki çipi ona uyduruyor. */
function extraChips(match) {
  const ou = match.markets.over_2_5, bt = match.markets.btts;
  if (!ou || !bt) return "";
  // Satırda yan marketlerden yalnızca BİRİ gösteriliyor: modelin daha
  // kararlı olduğu (%50'den en uzak) olan. İkisi birden 1X2 ile yan yana
  // durunca kendi kendini çürüten üçlüler çıkıyordu ("1 / Alt / KG Var" —
  // iki takım da gol atıp toplam 2'yi geçmediyse skor zorunlu olarak 1-1,
  // yani beraberlik). Tek yan market hiçbir sonuçla çelişemez.
  const ouEdge = Math.abs(ou[1] - 0.5);
  const btEdge = Math.abs(bt[1] - 0.5);
  const showOU = ouEdge >= btEdge;
  const over = ou[1] >= ou[0];
  const yes = bt[1] >= bt[0];
  const ch = match.home?.stats?.corners;
  const ca = match.away?.stats?.corners;
  const cornerTotal = Number.isFinite(ch) && Number.isFinite(ca) ? ch + ca : null;
  const mainText = showOU
    ? `<span class="mc-pill ${over ? "is-over" : "is-under"}"><i>⚽</i>2.5 ${over ? "Üst" : "Alt"} <b>%${pct(over ? ou[1] : ou[0])}</b></span>`
    : `<span class="mc-pill ${yes ? "is-over" : "is-under"}"><i>⚽</i>KG ${yes ? "Var" : "Yok"} <b>%${pct(yes ? bt[1] : bt[0])}</b></span>`;
  const cornerText = cornerTotal != null
    ? `<span class="mc-pill is-corner" title="Beklenen toplam korner"><i>🚩</i><b>${cornerTotal.toFixed(1)}</b> Korner</span>`
    : "";
  return `<div class="mc-pills">${mainText}${cornerText}</div>`;
}

function isTimeConfirmed(match) {
  if (!match) return true;
  if (match.time_confirmed === true) return true;
  // Yaklaşan 7 gün içindeki maçların başlama saati kesinleşmiştir.
  // Statik JSON eski olsa bile bugünün/bu haftanın maçlarına "saat?" basılmamalı.
  const diffDays = (new Date(match.kickoff).getTime() - Date.now()) / 864e5;
  if (diffDays <= 7) return true;
  return match.time_confirmed !== false;
}

function matchRow(match, index = 0) {
  const tbd = !isTimeConfirmed(match) ? '<span class="tbd">saat?</span>' : "";
  const live = liveKey(match);
  return `
    <a class="match" style="--i:${index}"${live ? ` data-live="${live}"` : ""}
       data-fmday="${fotmobDay(match.kickoff)}"
       href="#/mac/${encodeURIComponent(match.id)}">
      <div class="match-time"><span class="clock">${timeIn(match.kickoff)}</span>${tbd}${matchStar(match.id)}</div>
      <div class="match-teams">
        <div class="team-line">${crest(match.home.id)}<span class="team-name" data-team="${esc(match.home.id)}">${esc(match.home.name)}</span><span class="cards-h"></span><span class="team-score live-h"></span></div>
        <div class="team-line">${crest(match.away.id)}<span class="team-name" data-team="${esc(match.away.id)}">${esc(match.away.name)}</span><span class="cards-a"></span><span class="team-score live-a"></span></div>
      </div>
      <div class="match-markets">${oddsCells(match)}${extraChips(match)}</div>
      <div class="chev" aria-hidden="true">›</div>
    </a>`;
}

/** Satırdaki maç favorisi düğmesi. */
function matchStar(id) {
  const on = favMatches().has(id);
  return `<button class="star match-star${on ? " on" : ""}" type="button"
          data-favmatch="${esc(id)}" aria-pressed="${on}"
          aria-label="${on ? "Maçı favorilerden çıkar" : "Maçı favorilere ekle"}"
          title="${on ? "Favorilerden çıkar" : "Favorilere ekle"}">★</button>`;
}

const PICK_LABEL = ["1", "X", "2"];

/** Oynanmış maçta modelin maç öncesi tahminiyle gerçek sonucun karşılaştırması.
    Sadece düz ✓ / ✗ yerine 4 akıllı durum gösterir:
      1. Tam isabet (✓ 1 · %61)
      2. Çifte şans tuttu (≈ 1X · %84 — favori berabere kaldı)
      3. Sürpriz (⚡ Sürpriz · 2 %14 — düşük ihtimalli sonuç geldi)
      4. Ters sonuç (1 → 2 · %33 — yakın maçta diğer taraf kazandı) */
function forecastChip(result) {
  const f = result.forecast;
  if (!f || !Array.isArray(f.probs) || !result.score) return "";
  const [hg, ag] = result.score;
  const actual = hg > ag ? 0 : hg === ag ? 1 : 2;
  const pick = f.pick;
  const pickLbl = PICK_LABEL[pick] ?? "";
  const actLbl = PICK_LABEL[actual] ?? "";
  const pickProb = Number(f.probs[pick]) || 0;
  const actProb = Number(f.probs[actual]) || 0;

  if (f.hit || actual === pick) {
    return `<span class="pred-chip hit" title="Tam isabet: model ${pickLbl} (%${pct(pickProb)}) bekliyordu">
      <span class="mark">✓</span>${pickLbl} <b>%${pct(pickProb)}</b></span>`;
  }

  // Model 1 veya 2 dedi, maç berabere bitti → 1X / X2 çifte şans tuttu
  if (actual === 1 && (pick === 0 || pick === 2)) {
    const dcLabel = pick === 0 ? "1X" : "X2";
    const dcProb = pickProb + (Number(f.probs[1]) || 0);
    return `<span class="pred-chip near" title="Model ${pickLbl} (%${pct(pickProb)}) bekliyordu, maç berabere bitti ama ${dcLabel} (%${pct(dcProb)}) tuttu">
      <span class="mark">≈</span>${dcLabel} <b>%${pct(dcProb)}</b></span>`;
  }

  // Düşük ihtimalli büyük sürpriz
  if (actProb <= 0.22) {
    return `<span class="pred-chip upset" title="Sürpriz: model ${pickLbl} (%${pct(pickProb)}) bekliyordu, ${actLbl} (%${pct(actProb)}) kazandı">
      <span class="mark">⚡</span>Sürpriz · ${actLbl} <b>%${pct(actProb)}</b></span>`;
  }

  // Yakın / makul ihtimalli diğer sonuç
  return `<span class="pred-chip miss" title="Model ${pickLbl} (%${pct(pickProb)}) bekliyordu, sonuç ${actLbl} (%${pct(actProb)}) oldu">
    ${pickLbl} → ${actLbl} <b>%${pct(actProb)}</b></span>`;
}

/** `perspective` verilirse (takım sayfası) sonuç o takım açısından
    G/B/M olarak işaretleniyor. Sadece skora bakıp kimin kazandığını çıkarmak,
    takımın kâh ev kâh deplasman olduğu bir listede yorucu. */
function resultRow(result, index = 0, perspective = null, done = false) {
  const [hg, ag] = result.score;
  const mine = perspective === result.home.id ? [hg, ag]
    : perspective === result.away.id ? [ag, hg] : null;
  const outcome = !mine ? "" : mine[0] > mine[1] ? "G" : mine[0] === mine[1] ? "B" : "M";
  const label = { G: "Galibiyet", B: "Beraberlik", M: "Mağlubiyet" }[outcome] ?? "";
  return `
    <a class="match${done ? " is-done" : ""}"${outcome ? ` data-outcome="${outcome}"` : ""}
       style="--i:${index}" href="#/mac/${encodeURIComponent(result.id)}">
      <div class="match-time">${done
        // Gün listesinde oynanmamış maçlarla yan yana duruyorlar; başlama
        // saati yerine durumu yazmak ayrımı netleştiriyor. Canlı veriyle
        // güncellenen satırlar da aynı sözcüğü kullanıyor.
        ? `<span class="clock">BİTTİ</span>`
        : timeIn(result.kickoff)}${matchStar(result.id)}</div>
      <div class="match-teams">
        <div class="team-line${hg < ag ? " dim" : ""}">
          ${crest(result.home.id)}<span class="team-name" data-team="${esc(result.home.id)}">${esc(result.home.name)}</span>
          <span class="team-score">${hg}</span>
        </div>
        <div class="team-line${ag < hg ? " dim" : ""}">
          ${crest(result.away.id)}<span class="team-name" data-team="${esc(result.away.id)}">${esc(result.away.name)}</span>
          <span class="team-score">${ag}</span>
        </div>
      </div>
      <div class="match-markets">
        ${outcome ? `<span class="pill ${outcome}" title="${label}">${outcome}</span>` : ""}
        ${forecastChip(result)}
        ${result.xg ? `<span class="extra-chip">xG <b>${result.xg[0]} - ${result.xg[1]}</b></span>` : ""}
      </div>
      <div class="chev" aria-hidden="true">›</div>
    </a>`;
}

function groupByDay(matches) {
  const groups = new Map();
  for (const m of matches) {
    const key = dayKey(m.kickoff);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(m);
  }
  return [...groups.entries()].sort(([a], [b]) => a.localeCompare(b));
}

/* Maç, kick-off'tan 3.5 saat sonra tahmin listesinden düşüp sonuçlara
   geçiyor. Gün listeleri yalnızca tahmin listesini okuduğu için o maçlar
   günün listesinden TAMAMEN kayboluyordu — bugün oynanmış bir maçı görmek
   için lig sayfasının Sonuçlar sekmesine gitmek gerekiyordu. Skor zaten
   elimizde; günün listesinde skoruyla duruyorlar. */

/** Tahminli maç mı, oynanmış maç mı — ayrım skorun varlığından. */
const dayRow = (m, i) => (m.score ? resultRow(m, i, null, true) : matchRow(m, i));

/** Verilen günlerde oynanmış maçlar; gün listesine karıştırılmak üzere.

    İki kaynak birleşiyor: statik sonuçlar ve canlı veriden tamamlananlar
    (pipeline üç saatte bir çalıştığı için arada biten maçlar henüz statikte
    yok). Böylece o gün biten HER maç aynı biçimde, skoruyla çiziliyor —
    bitmiş bir maçın kimi satırda tahmin kutuları kimi satırda skor
    göstermesi kafa karıştırıyordu.

    Sonuçlarda lig kodu yok, lig dosyasının içinde zaten belli; gün listesi
    maçları lig lig grupladığı için burada ekleniyor. */
function playedOn(data, days) {
  const onDay = (r) => days.has(dayKey(r.kickoff));
  const fresh = freshResults(data).filter(onDay);
  const known = new Set(fresh.map((r) => r.id));
  const stored = (data.results ?? []).filter((r) => onDay(r) && !known.has(r.id));
  return [...fresh, ...stored].map((r) => ({ ...r, league: data.league }));
}

function matchListHTML(matches, played = []) {
  const done = new Set(played.map((r) => r.id));
  const all = [...matches.filter((m) => !done.has(m.id)), ...played]
    .sort((a, b) => a.kickoff.localeCompare(b.kickoff));
  if (!all.length) return `<div class="empty">Bu pencerede oynanacak maç yok.</div>`;
  return groupByDay(all).map(([, list]) => `
    <div class="date-head">${esc(dayLabel(list[0].kickoff))}</div>
    <div class="match-list">${list.map(dayRow).join("")}</div>
  `).join("");
}

// ─── Tarih şeridi ──────────────────────────────────────────────────────────

/** Maçları güne göre filtrelemek için kaydırılabilir gün seçici.
    Maçı olmayan günler devre dışı gösteriliyor — kullanıcı boş bir güne
    tıklayıp "site bozuk" sanmasın. */
/* Gün listesinde durum sekmeleri: tümü / canlı / sıradaki.

   Filtre saf DOM işi, yeniden çizim yok. Sebebi: canlı veri zaten her
   yoklamada satırlara `.is-live` ve `.is-done` sınıflarını basıyor, yani
   sınıflandırma bedava. Sekmeye basmak veri indirmiyor, HTML üretmiyor,
   sadece satırları gizleyip sayaçları tazeliyor.

   Sayaçlar da bu yüzden kendiliğinden güncel kalıyor: applyLive() her
   yoklamadan sonra applyDayFilter()'ı çağırıyor, bir maç başladığında
   "Canlı" sayısı sekmede kendi kendine artıyor. */
const DAY_TABS = [
  { key: "all", label: "Tümü" },
  { key: "live", label: "Canlı" },
  { key: "next", label: "Sıradaki" },
];

/* Bağlamsal lig şeridi.

   Eskiden filtre "⚙ Ligler 20/20" düğmesiydi: bir ligi gizlemek için aç →
   ızgarada bul → dokun → kapat, dört adım. Oysa asıl istenen şey neredeyse
   her zaman "şu gün bu ligi görmeyeyim".

   Şerit yalnızca SEÇİLİ GÜN maçı olan ligleri gösteriyor — o gün maçı
   olmayan on ligi listelemek yer harcamaktan başka bir işe yaramıyordu.
   Dokunmak tek adımda gizliyor, çip sönükleşerek geri alınabilir olduğunu
   belli ediyor. Kalan ligler için panel "+N" girişinde duruyor.

   Sayılar günün dizininden geliyor, ligin dosyasını indirmeden; gizli bir
   lig de şeritte görünüyor (yoksa geri açmanın yolu kalmazdı). */
function leagueStripHTML(meta, dayCounts, hidden) {
  // Şerit sabit: beş büyük lig + Süper Lig (tier 0) ve Avrupa kupaları (tier 1).
  const main = meta.leagues.filter((l) => (l.tier ?? 0) <= 1);
  const codes = main.map((l) => l.code);
  if (!codes.length) return "";
  const byCode = Object.fromEntries(meta.leagues.map((l) => [l.code, l]));

  // Rozet: bugün maçı olan besleyici lig ve milli takım yarışması sayısı.
  const rest = meta.leagues.filter(
    (l) => ((l.tier ?? 0) >= 2) && dayCounts[l.code]).length;


  // Yalnızca logo: adlarla birlikte 12 çip sayfanın başını araç çubuğuna
  // çeviriyordu. Ad ve maç sayısı erişilebilir etikette duruyor, üzerine
  // gelince de görünüyor.
  const chips = codes.map((code) => {
    const league = byCode[code];
    const on = !hidden.has(code);
    const n = dayCounts[code] ?? 0;
    const label = n ? `${league.name} · ${n} maç` : `${league.name} · bugün maç yok`;
    return `<button class="lchip${on ? "" : " off"}" type="button"
            data-toggle-league="${esc(code)}" aria-pressed="${on}"
            title="${esc(label)}${on ? " — gizle" : " — göster"}"
            aria-label="${esc(label)}${on ? "" : " — gizli"}">
      ${leagueLogo(code)}${n ? `<b class="lc-n">${n}</b>` : ""}
    </button>`;
  }).join("");

  return `<div class="lstrip">
    <div class="lstrip-track">${chips}</div>
    <div class="lstrip-end">
      <button class="lchip act" type="button" data-filter="toggle"
              title="${rest ? `Bugün ${rest} diğer ligde maç var` : "Diğer ligler"}">Diğer ligler
        ${rest ? `<b class="lc-n">${rest}</b>` : ""}</button>
    </div>
  </div>`;
}

function dayTabsHTML() {
  const active = state.dayTab ?? "all";
  return `<div class="daytabs" role="tablist" aria-label="Maç durumu">
    ${DAY_TABS.map((t) => `
      <button class="daytab${t.key === active ? " on" : ""}" type="button"
              role="tab" aria-selected="${t.key === active}" data-daytab="${t.key}">
        ${t.key === "live" ? '<span class="dt-dot"></span>' : ""}${t.label}
        <span class="dt-count" data-count="${t.key}">0</span>
      </button>`).join("")}
  </div>
  <div class="daytab-empty" hidden></div>`;
}

/* Lig başlığındaki durum çubukları: her maç bir dikey çizgi.

   Yeşil oynanmadı, sarı oynanıyor, kırmızı bitti. Sayı yazmaktan daha çok
   şey söylüyor — "2 maç" bir ligin gününün bittiğini de, henüz
   başlamadığını da aynı şekilde gösteriyordu.

   Çubuklar filtreden bağımsız: "Canlı" sekmesindeyken bile ligin o günkü
   tamamını özetliyorlar, yoksa özet olmaktan çıkarlardı. */
function paintBars(head, rows) {
  const bars = head.querySelector(".lh-bars");
  if (!bars) return;
  let live = 0, done = 0, next = 0;
  for (let i = 0; i < bars.children.length; i += 1) {
    const row = rows[i];
    const cls = !row ? "next"
      : row.classList.contains("is-live") ? "live"
      : row.classList.contains("is-done") ? "done" : "next";
    bars.children[i].className = cls;
    if (cls === "live") live += 1;
    else if (cls === "done") done += 1;
    else next += 1;
  }
  // Renk tek başına erişilebilir değil; aynı bilgi metin olarak da duruyor.
  const parts = [];
  if (next) parts.push(`${next} oynanmadı`);
  if (live) parts.push(`${live} oynanıyor`);
  if (done) parts.push(`${done} bitti`);
  const label = `${rows.length} maç · ${parts.join(" · ")}`;
  head.title = label;
  const sr = head.querySelector(".lh-sr");
  if (sr) sr.textContent = label;
}

function applyDayFilter() {
  const root = el("view");
  const bar = root?.querySelector(".daytabs");
  if (!bar) return;

  const active = state.dayTab ?? "all";
  const counts = { all: 0, live: 0, next: 0 };
  let shownTotal = 0;
  let leaguesShown = 0;

  for (const list of root.querySelectorAll(".match-list")) {
    // Önceki günden devam edenler bloğu revealCarry() tarafından yönetiliyor;
    // ikimiz de `hidden` yazsak birbirimizi ezerdik.
    if (list.closest(".carry")) continue;

    let shown = 0;
    const rows = [...list.querySelectorAll(".match")];
    for (const row of rows) {
      const live = row.classList.contains("is-live");
      const done = row.classList.contains("is-done");
      counts.all += 1;
      if (live) counts.live += 1;
      else if (!done) counts.next += 1;

      const ok = active === "all" ? true
        : active === "live" ? live
        : !live && !done;
      row.hidden = !ok;
      if (ok) shown += 1;
    }
    list.hidden = shown === 0;
    shownTotal += shown;
    if (shown > 0) leaguesShown += 1;

    // Grubu boşalan lig başlığı da gizleniyor, yoksa altı boş başlıklar
    // kalırdı. Sayısı da görünen kadarını yazıyor: "5 maç" yazan bir başlığın
    // altında iki satır durması kafa karıştırıcıydı.
    const head = list.previousElementSibling;
    if (head?.classList.contains("league-head") ||
        head?.classList.contains("pinned-head")) {
      head.hidden = shown === 0;
      paintBars(head, rows);
    }
  }

  for (const button of bar.querySelectorAll("[data-daytab]")) {
    const on = button.dataset.daytab === active;
    button.classList.toggle("on", on);
    button.setAttribute("aria-selected", String(on));
  }
  for (const node of bar.querySelectorAll("[data-count]")) {
    node.textContent = counts[node.dataset.count] ?? 0;
  }
  bar.classList.toggle("has-live", counts.live > 0);

  const dayHead = root.querySelector(".date-head[data-daylabel]");
  if (dayHead) {
    dayHead.textContent =
      `${dayHead.dataset.daylabel} · ${shownTotal} maç · ${leaguesShown} lig`;
  }

  const empty = root.querySelector(".daytab-empty");
  if (empty) {
    empty.hidden = shownTotal > 0;
    empty.textContent = active === "live"
      ? "Şu anda oynanan maç yok."
      : "Bu güne ait sıradaki maç kalmadı.";
  }
}

function dateStripHTML(dates, selected, start, counts) {
  const window7 = dates.slice(start, start + STRIP_DAYS);
  const buttons = window7.map((key) => {
    const d = keyDate(key);
    const n = counts.get(key) ?? 0;
    return `
      <button class="day-btn" type="button" data-day="${key}"
              aria-pressed="${key === selected}" ${n ? "" : "disabled"}>
        <span class="dow">${DOW[d.getUTCDay()]}</span>
        <span class="dnum">${String(d.getUTCDate()).padStart(2, "0")}/${String(d.getUTCMonth() + 1).padStart(2, "0")}</span>
        ${n ? '<span class="dot"></span>' : ""}
      </button>`;
  }).join("");

  const canPrev = start > 0;
  const canNext = start + STRIP_DAYS < dates.length;
  return `
    <div class="datestrip">
      <button class="strip-nav" type="button" data-strip="-1" ${canPrev ? "" : "disabled"}
              aria-label="Önceki günler">‹</button>
      <div class="strip-track">${buttons}</div>
      <button class="strip-nav" type="button" data-strip="1" ${canNext ? "" : "disabled"}
              aria-label="Sonraki günler">›</button>
      <span class="cal-wrap">
        <button class="strip-nav cal-btn" type="button" data-cal="toggle"
                aria-expanded="${state.calOpen}" aria-label="Takvimden tarih seç">${CAL_ICON}</button>
        ${state.calOpen ? calendarHTML(dates, selected, counts) : ""}
      </span>
    </div>`;
}

const MONTHS = ["Ocak", "Şubat", "Mart", "Nisan", "Mayıs", "Haziran",
                "Temmuz", "Ağustos", "Eylül", "Ekim", "Kasım", "Aralık"];
const CAL_DOW = ["Pt", "Sa", "Ça", "Pe", "Cu", "Ct", "Pa"];

/** Ay takvimi. Maçı olan günler noktalı ve tıklanabilir, diğerleri devre dışı. */
function calendarInner(dates, selected, counts) {
  const first = dates[0], last = dates[dates.length - 1];
  const month = state.calMonth ?? selected.slice(0, 7);
  const [year, mon] = month.split("-").map(Number);

  const firstOfMonth = new Date(Date.UTC(year, mon - 1, 1));
  const daysInMonth = new Date(Date.UTC(year, mon, 0)).getUTCDate();
  // Pazartesi haftanın ilk günü: getUTCDay 0=Pazar, bunu 6'ya kaydırıyoruz.
  const lead = (firstOfMonth.getUTCDay() + 6) % 7;

  const cells = Array.from({ length: lead }, () => '<span class="cal-empty"></span>');
  for (let day = 1; day <= daysInMonth; day += 1) {
    const key = `${year}-${String(mon).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    const n = counts.get(key) ?? 0;
    const classes = ["cal-day"];
    if (key === todayKey()) classes.push("today");
    cells.push(`
      <button class="${classes.join(" ")}" type="button" data-day="${key}"
              aria-pressed="${key === selected}" ${n ? "" : "disabled"}>
        ${day}${n ? '<span class="cal-dot"></span>' : ""}
      </button>`);
  }

  const prevMonth = mon === 1 ? `${year - 1}-12` : `${year}-${String(mon - 1).padStart(2, "0")}`;
  const nextMonth = mon === 12 ? `${year + 1}-01` : `${year}-${String(mon + 1).padStart(2, "0")}`;
  const canPrev = prevMonth >= first.slice(0, 7);
  const canNext = nextMonth <= last.slice(0, 7);
  const todayUsable = counts.has(todayKey());

  return `
      <div class="cal-head">
        <button class="cal-nav" type="button" data-calmonth="${prevMonth}"
                ${canPrev ? "" : "disabled"} aria-label="Önceki ay">‹</button>
        <strong>${MONTHS[mon - 1]} ${year}</strong>
        <button class="cal-nav" type="button" data-calmonth="${nextMonth}"
                ${canNext ? "" : "disabled"} aria-label="Sonraki ay">›</button>
      </div>
      <div class="cal-grid cal-dow">${CAL_DOW.map((d) => `<span>${d}</span>`).join("")}</div>
      <div class="cal-grid">${cells.join("")}</div>
      <div class="cal-foot">
        <button class="cal-today-btn" type="button" data-day="${todayKey()}"
                ${todayUsable ? "" : "disabled"}>Bugün</button>
      </div>`;
}

// Bulanık katman takvimle AYNI yığınlama bağlamında olmalı. Kök seviyeye
// koyduğumda .datestrip'in kendi bağlamı yüzünden takvimin z-index'i o
// katmanın altında kalıyor ve takvimin kendisi de bulanıklaşıyordu.
const calendarHTML = (dates, selected, counts) =>
  `<div class="cal-scrim" aria-hidden="true"></div>
   <div class="cal" role="dialog" aria-label="Tarih seç">
     ${calendarInner(dates, selected, counts)}
   </div>`;

/** Seçili günün öne çıkan 4 maçını (favori, gol, korner, dengeli) kart şeridi olarak döner. */
function dayHighlightsHTML(list, names) {
  const pool = list.filter((m) => !m.score && m.markets?.result);
  if (pool.length < 2) return "";

  const used = new Set();
  const pickBest = (candidates, scoreFn) => {
    let best = null, bestVal = -Infinity;
    for (const m of candidates) {
      if (used.has(m.id)) continue;
      const v = scoreFn(m);
      if (v != null && Number.isFinite(v) && v > bestVal) {
        bestVal = v;
        best = m;
      }
    }
    if (best) used.add(best.id);
    return best ? { match: best, val: bestVal } : null;
  };

  const cards = [];

  // 1) Günün Favorisi
  const favPick = pickBest(pool, (m) => {
    const p = m.markets.result;
    return Math.max(p[0], p[2]);
  });
  if (favPick && favPick.val >= 0.45) {
    const m = favPick.match;
    const p = m.markets.result;
    const isH = p[0] >= p[2];
    const team = isH ? m.home : m.away;
    cards.push({
      kind: "fav",
      kicker: "Günün Favorisi",
      icon: "🎯",
      match: m,
      stat: `${team.short || team.name} %${pct(favPick.val)}`,
      sub: names[m.league] ?? m.league,
    });
  }

  // 2) En Gollü Beklenti
  const goalPick = pickBest(pool, (m) => {
    const ov = m.markets?.over_2_5?.[1];
    const [lh, la] = m.lambdas ?? [];
    const tot = Number.isFinite(lh) && Number.isFinite(la) ? lh + la : null;
    if (ov == null) return null;
    return ov + (tot ? tot * 0.01 : 0);
  });
  if (goalPick) {
    const m = goalPick.match;
    const ov = m.markets.over_2_5[1];
    const [lh, la] = m.lambdas ?? [];
    const tot = Number.isFinite(lh) && Number.isFinite(la) ? lh + la : null;
    cards.push({
      kind: "goals",
      kicker: "En Gollü Beklenti",
      icon: "🔥",
      match: m,
      stat: `2.5 Üst %${pct(ov)}`,
      sub: tot != null ? `${tot.toFixed(1)} beklenen gol` : (names[m.league] ?? m.league),
    });
  }

  // 3) Korner Yağmuru
  const cornerPick = pickBest(pool, (m) => {
    const cm = computeCornerMarkets(m);
    return cm?.total ?? null;
  });
  if (cornerPick && cornerPick.val >= 8.0) {
    const m = cornerPick.match;
    cards.push({
      kind: "corners",
      kicker: "Korner Yağmuru",
      icon: "🚩",
      match: m,
      stat: `${cornerPick.val.toFixed(1)} korner`,
      sub: names[m.league] ?? m.league,
    });
  }

  // 4) Sürpriz / Dengeli (KG Var yüksek veya en yakın 1-2 dengesi)
  const balPick = pickBest(pool, (m) => {
    const p = m.markets.result;
    const diff = Math.abs(p[0] - p[2]);
    const btts = m.markets?.btts?.[1] ?? 0;
    return (1 - diff) * 0.65 + btts * 0.35;
  });
  if (balPick) {
    const m = balPick.match;
    const btts = m.markets?.btts?.[1];
    const p = m.markets.result;
    cards.push({
      kind: "clash",
      kicker: "Dengeli Mücadele",
      icon: "⚡",
      match: m,
      stat: btts != null && btts >= 0.52 ? `KG Var %${pct(btts)}` : `1: %${pct(p[0])} · 2: %${pct(p[2])}`,
      sub: names[m.league] ?? m.league,
    });
  }

  if (cards.length < 2) return "";

  return `
    <section class="hl-strip" aria-label="Günün öne çıkanları">
      <div class="hl-head">
        <span class="hl-title">Günün öne çıkanları</span>
        <button class="hl-action" type="button" data-coupon-open>🎫 Otomatik kupon oluştur ›</button>
      </div>
      <div class="hl-grid">
        ${cards.map((c) => {
          const m = c.match;
          const hn = m.home.short || m.home.name;
          const an = m.away.short || m.away.name;
          return `
            <a class="hl-card kind-${c.kind}" href="#/mac/${encodeURIComponent(m.id)}"
               data-clash-home="${esc(m.home.id)}" data-clash-away="${esc(m.away.id)}"
               data-clash-hn="${esc(hn)}" data-clash-an="${esc(an)}">
              <div class="hl-top">
                <span class="hl-kicker"><i aria-hidden="true">${c.icon}</i>${esc(c.kicker)}</span>
                <span class="hl-time">${esc(timeIn(m.kickoff))}</span>
              </div>
              <div class="hl-teams">
                <span class="hl-team">${crest(m.home.id)}<b>${esc(hn)}</b></span>
                <span class="hl-vs">–</span>
                <span class="hl-team">${crest(m.away.id)}<b>${esc(an)}</b></span>
              </div>
              <div class="hl-foot">
                <strong class="hl-stat">${esc(c.stat)}</strong>
                <small>${esc(c.sub)}</small>
              </div>
            </a>`;
        }).join("")}
      </div>
    </section>`;
}

// ─── Görünümler ────────────────────────────────────────────────────────────

async function viewHome() {
  setPageTitle();
  const meta = await getJSON("meta.json");
  const hidden = hiddenLeagues();
  // Veri yalnızca maçı olan yarışmalar için yükleniyor, ama FİLTREDE hepsi
  // görünüyor: Avrupa Ligi ve Konferans Ligi henüz başlamadığı için listeden
  // düşüyorlardı ve kupalar grubu eksik görünüyordu.
  const active = meta.leagues.filter((l) => l.upcoming > 0);
  // Ana sayfa tek bir günü gösteriyor ama eskiden yirmi lig dosyasının
  // tamamını indiriyordu (1 MB). Gün dizini hangi günde hangi yarışmanın
  // maçı olduğunu söylüyor; yalnızca gerekli dosyalar çekiliyor.
  let dayIndex = null;
  try { dayIndex = await getJSON("index.json"); } catch { /* eski dağıtım */ }

  const today = todayKey();

  /* Dizin biçimi değişebiliyor ve kod ile veri AYRI akışlarda yayınlanıyor:
     kod saniyeler içinde, veri dakikalar sonra. Aradaki pencerede yeni kod
     eski dizini okuyor. Biçim doğrudan okunsaydı site o pencerede tamamen
     boş kalırdı — bir kez öyle oldu. İki biçim de destekleniyor. */
  const dayLeagues = (day) => {
    const info = dayIndex?.days?.[day];
    if (!info) return {};
    // Eski biçim: {n, leagues:[...]}. Yarışma başına sayı yok, 1 sayılıyor;
    // şeridin toplamı biraz düşük çıkar ama hiçbir şey kaybolmaz.
    if (Array.isArray(info.leagues)) {
      return Object.fromEntries(info.leagues.map((code) => [code, 1]));
    }
    return info;
  };

  // Şerit ve takvim için gün listesi dizinden; dosya indirmeden. Sayım
  // YALNIZCA görünür yarışmalardan: filtre açıkken şeritte "18 maç" yazan
  // bir güne gidip boş liste görmek kafa karıştırıcıydı.
  const counts = new Map();
  if (dayIndex) {
    for (const day of Object.keys(dayIndex.days ?? {})) {
      let n = 0;
      for (const [code, count] of Object.entries(dayLeagues(day))) {
        if (!hidden.has(code)) n += count;
      }
      if (n) counts.set(day, n);
    }
  }

  let selected = state.day;
  if (!selected || (dayIndex && !counts.has(selected))) {
    selected = counts.has(today) ? today
      : [...counts.keys()].sort().find((k) => k >= today) ?? [...counts.keys()][0];
  }

  // Seçili gün + bir önceki gün (gece yarısını aşan maçlar için) + bugün
  // (oynanmışlar listede kalıyor).
  const codesOn = (day) => Object.keys(dayLeagues(day));
  const wanted = dayIndex
    ? new Set([
        ...codesOn(selected),
        ...codesOn(shiftKey(selected, -1)),
        ...codesOn(today),
      ])
    : new Set(active.map((l) => l.code));

  // Seçili günün oynanmış maçları da listede: geçmiş bir güne bakan
  // kullanıcı o günün sonuçlarını görmeli, yalnızca bugünü değil.
  const days = new Set([selected, today]);

  const all = [];
  let predictions = dayIndex?.total ?? 0;
  const selectedLeagues = active.filter(
    (league) => !hidden.has(league.code) && wanted.has(league.code),
  );
  const leagueData = await Promise.all(selectedLeagues.map(async (league) => ({
    league,
    data: await getJSON(`${league.code}.json`),
  })));
  for (const { league, data } of leagueData) {
    if (!dayIndex) predictions += data.matches.length;
    const played = playedOn(data, days);
    const done = new Set(played.map((r) => r.id));
    all.push(...data.matches.filter((m) => !done.has(m.id)));
    all.push(...played);
  }
  noteLiveDays(all);
  all.sort((a, b) => a.kickoff.localeCompare(b.kickoff));
  const idle = meta.leagues.filter((l) => l.upcoming === 0);
  const idleNote = idle.length ? `
    <details class="idle-note">
      <summary>${idle.length} turnuvanın fikstürü henüz açıklanmadı · yayınlandığında otomatik eklenecek</summary>
      <p>${idle.map((l) => esc(l.name)).join(" · ")}</p>
    </details>` : "";

  lastList = { href: "#/", label: "Tüm maçlar" };

  // Panel gövde seviyesinde; #view yeniden çizilse de o kapta duruyor.
  paintFilter(meta.leagues);

  const head = `
    <div class="page-head${state.filterOpen ? " filter-open" : ""}">
      <div class="page-title">
        <h1>Yaklaşan maçlar</h1>
      </div>
      <p class="sub">Önümüzdeki ${meta.window_days} günün maçları · ${predictions} tahmin ·
        <a href="#/model">model ne kadar isabetli?</a></p>

    </div>`;

  if (!all.length) {
    const why = hidden.size
      ? "Seçili ligler gizli. Yukarıdan lig filtresini açıp tekrar göster."
      : "Yaklaşan maç yok.";
    return `${head}${idleNote}<div class="empty">${why}</div>`;
  }

  // Dizin yoksa (eski dağıtım) sayım yüklenen maçlardan çıkarılıyor.
  if (!dayIndex) {
    for (const m of all) {
      const key = dayKey(m.kickoff);
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    if (!selected || !counts.has(selected)) {
      selected = counts.has(today) ? today : [...counts.keys()].sort()[0];
    }
  }

  // Şerit kesintisiz olmalı: maçı olmayan günler de görünsün ki kullanıcı
  // takvimde boşluk olduğunu anlasın.
  const keys = [...counts.keys()].sort();
  const dates = [];
  if (keys.length) {
    for (let key = keys[0]; key <= keys[keys.length - 1]; key = shiftKey(key, 1)) {
      dates.push(key);
    }
  }

  let start = state.stripStart;
  if (start == null) start = dates.indexOf(selected) - 2;
  start = clamp(start, 0, Math.max(0, dates.length - STRIP_DAYS));

  // Takvimin tek başına yeniden çizilebilmesi için gereken bağlam.
  // Olmazsa ay değiştirmek tüm sayfayı yeniden çizmeyi gerektirirdi.
  state.calCtx = { dates, selected, start, counts };

  const list = all.filter((m) => dayKey(m.kickoff) === selected);

  // Gece yarısını aşan maçlar: bir önceki güne ait olup hâlâ devam edenler
  // seçili günün listesinde yer almıyor ve ekrandan tamamen kayboluyordu.
  // Adayları gizli olarak basıyoruz; applyLive() yalnızca gerçekten devam
  // edenleri açıyor. Böylece canlı durumu bilmeden render edebiliyoruz.
  const previous = shiftKey(selected, -1);
  // Oynanmış maçlar buraya girmemeli: devam eden maç adaylarını arıyoruz.
  const carry = all.filter((m) => !m.score && dayKey(m.kickoff) === previous && liveKey(m));
  const carryHTML = carry.length ? `
    <div class="carry" hidden>
      <div class="date-head carry-head">Önceki günden devam eden</div>
      <div class="match-list">${carry.map(matchRow).join("")}</div>
    </div>` : "";

  // Gün içindeki maçlar lig lig ayrılıyor: karışık bir listede hangi maçın
  // hangi ligden olduğunu okumak zordu. Ligler o gün ilk maçı oynayandan
  // başlayarak sıralanıyor.
  // Favori takımların maçları günün en üstüne sabitleniyor ve lig
  // gruplarından çıkarılıyor — yoksa aynı maç iki kez görünürdü.
  const favs = favourites();
  const favM = favMatches();
  // Hem favori takımın maçı hem tek tek işaretlenmiş maçlar aynı blokta.
  // İkisi ayrı başlık olsaydı aynı maç iki yerde görünebilirdi.
  const isFav = (m) => favM.has(m.id) || favs.has(m.home.id) || favs.has(m.away.id);
  const pinned = list.filter(isFav);
  const rest = list.filter((m) => !isFav(m));

  const pinnedHTML = pinned.length ? `
    <div class="date-head pinned-head">★ Favoriler</div>
    <div class="match-list">${pinned.map(dayRow).join("")}</div>` : "";

  const byLeague = new Map();
  for (const m of rest) {
    if (!byLeague.has(m.league)) byLeague.set(m.league, []);
    byLeague.get(m.league).push(m);
  }
  const names = Object.fromEntries(meta.leagues.map((l) => [l.code, l.name]));
  // Favori ligler önce, sonra o gün ilk maçı oynayandan başlayarak sırayla.
  const favL = favLeagues();
  const groups = [...byLeague.entries()]
    .sort(([ca, a], [cb, b]) => {
      const fa = favL.has(ca), fb = favL.has(cb);
      if (fa !== fb) return fa ? -1 : 1;
      return a[0].kickoff.localeCompare(b[0].kickoff);
    })
    .map(([code, matches]) => `
      <a class="league-head${favL.has(code) ? " is-fav" : ""}"
         href="#/lig/${encodeURIComponent(code)}">
        ${leagueLogo(code)}
        <span class="lh-name">${esc(names[code] ?? code)}</span>
        <span class="lh-bars" aria-hidden="true">${
          matches.map(() => "<i></i>").join("")}</span>
        <span class="lh-sr"></span>
        ${leagueStar(code)}
        <span class="chev" aria-hidden="true">›</span>
      </a>
      <div class="match-list">${matches.map(dayRow).join("")}</div>`).join("");

  return `
    ${head}
    ${idleNote}
    ${dateStripHTML(dates, selected, start, counts)}
    ${leagueStripHTML(meta, dayLeagues(selected), hidden)}
    ${dayTabsHTML()}
    ${dayHighlightsHTML(list, names)}
    ${carryHTML}
    ${pinnedHTML}
    <div class="date-head" data-daylabel="${esc(dayLabel(list[0].kickoff))}">${
      esc(dayLabel(list[0].kickoff))} · ${list.length} maç ·
      ${new Set(list.map((m) => m.league)).size} lig</div>
    ${groups}`;
}

/** Tahmin penceresinin ötesindeki maçlar: sade fikstür, tahmin yok.
    O kadar ileri tarihte form verisi anlamsız ve saatler de kesin değil. */
async function seasonRestHTML(code, data) {
  let all;
  try {
    all = await getJSON(`${code}-fixtures.json`);
  } catch {
    return "";   // fikstür dosyası yoksa sessizce atlanıyor
  }
  const shown = new Set(data.matches.map((m) => m.id));
  const rest = (all.fixtures ?? []).filter((m) => !shown.has(m.id));
  if (!rest.length) return "";
  return `
    <div class="date-head">Sezonun kalanı · ${rest.length} maç</div>
    <div class="match-list">${rest.map(fixtureRow).join("")}</div>`;
}

async function viewLeague(code, tab) {
  const data = await getJSON(`${code}.json`);
  const tabTitle = tab === "puan" ? " — Puan Durumu" : tab === "sonuclar" ? " — Sonuçlar" : "";
  setPageTitle(`${data.name}${tabTitle}`);
  noteLiveDays(data.matches);
  const base = `#/lig/${encodeURIComponent(code)}`;
  lastList = { href: base, label: data.name, league: code };
  const tabs = [["", "Maçlar"], ["puan", "Puan Durumu"], ["sonuclar", "Sonuçlar"]]
    .map(([slug, label]) => {
      const href = slug ? `${base}/${slug}` : base;
      const current = (tab ?? "") === slug ? ' aria-current="page"' : "";
      return `<a class="tab" href="${href}"${current}>${label}</a>`;
    }).join("");

  let body;
  if (tab === "puan") body = standingsHTML(data);
  else if (tab === "sonuclar") body = resultsHTML(data);
  else {
    // Tahmin penceresi 14 gün; ondan uzaktaki maçlar da fikstür olarak
    // görünsün. Avrupa Ligi 16 Eylül'de, Konferans Ligi 15 Ekim'de
    // başlıyor ve pencereye girmedikleri için sayfaları bomboştu.
    const rest = await seasonRestHTML(code, data);
    const played = playedOn(data, new Set([todayKey()]));
    // Altında yüzlerce maç dururken "oynanacak maç yok" demek anlamsız.
    body = (data.matches.length || played.length || !rest)
      ? matchListHTML(data.matches, played) + rest
      : `<p class="note">Bu yarışma tahmin penceresinin (${data.matches.length
          ? "" : "14 gün"}) dışında başlıyor; aşağıda sezonun tam fikstürü
          var, maçlar yaklaştıkça tahminleri eklenecek.</p>${rest}`;
  }

  const lgResult = data.metrics?.result;
  const measured = lgResult
    ? ` Geriye dönük ölçümde bu ligde 1X2 tahminleri baseline'dan
        %${(lgResult.skill * 100).toFixed(1)} daha iyi (${lgResult.n} maç).` : "";
  const xgNote = data.has_xg === false ? `
    <p class="note">Bu lig için xG verisi bulunmuyor; tahminler yalnızca gol,
      form ve Elo verisine dayanıyor.${measured}</p>` : "";

  // Ölçülmüş kazancı %2'nin altında kalan yarışmalarda tahmin gösteriyoruz
  // ama güvenilir olduğunu iddia etmiyoruz. Avrupa kupaları böyle: takımların
  // çoğunun karşılaştırılabilir bir geçmişi yok ve model orada taban orandan
  // ayrışamıyor.
  const weak = lgResult && lgResult.reliable === false ? `
    <p class="note warn">Model bu yarışmada <strong>güvenilir değil</strong>:
      ${lgResult.n} maçlık ölçümde baseline'dan yalnızca
      %${(lgResult.skill * 100).toFixed(1)} daha iyi çıktı (eşik %2).
      Tahminler gösteriliyor ama bunlara dayanarak karar verme.
      <a href="#/model">ölçümün tamamı</a></p>` : "";

  return `
    <div class="page-head">
      <div class="page-title">${leagueLogo(code)}<h1>${esc(data.name)}</h1></div>
      <p class="sub">${esc(data.season)} sezonu · ${data.matches.length} yaklaşan maç ·
        ${data.results.length} oynanmış</p>
      <nav class="tabs">${tabs}</nav>
    </div>
    ${weak}${xgNote}
    ${body}`;
}

/* ── Canlı tamamlama ───────────────────────────────────────────────────
   Pipeline üç saatte bir çalışıyor; o aralıkta biten maçlar statik veriye
   girmemiş oluyor ve puan durumu ile sonuçlar geride kalıyordu. Canlı skor
   zaten elimizde olduğu için eksik maçları istemci tarafında tamamlıyoruz.
   Kaynak veri değişmiyor, yalnızca gösterim tamamlanıyor. */

/** Statik veriye henüz girmemiş, bitmiş maçlar. */
function freshResults(data) {
  const known = new Set(data.results.map((r) => r.id));
  const out = [];
  for (const m of data.matches ?? []) {
    if (known.has(m.id)) continue;
    const state = liveData.get(liveKey(m) ?? "");
    if (!state?.finished || state.home == null || state.away == null) continue;
    out.push({
      id: m.id, league: m.league ?? data.league, kickoff: m.kickoff, round: m.round,
      home: m.home, away: m.away,
      score: [state.home, state.away],
      xg: null,
      // Maç öncesi tahmin elimizde; isabetini burada hesaplayabiliyoruz.
      forecast: forecastFor(m, state),
      fresh: true,
    });
  }
  return out.sort((a, b) => b.kickoff.localeCompare(a.kickoff));
}

function forecastFor(match, state) {
  const probs = match.markets?.result;
  if (!probs) return null;
  const outcome = state.home > state.away ? 0 : (state.home === state.away ? 1 : 2);
  const pick = probs.indexOf(Math.max(...probs));
  return { probs, pick, hit: pick === outcome };
}

/** Şu anda oynanan maçlar. Puan durumuna geçici olarak işleniyor: tablo,
    skorlar o an geçerliymiş gibi sıralanıyor. Hangi satırın canlı olduğunu
    skor rozeti, sıralamanın nasıl değiştiğini ok gösteriyor. */
function ongoingMatches(data) {
  const out = [];
  for (const m of data.matches ?? []) {
    const state = liveData.get(liveKey(m) ?? "");
    if (!state?.ongoing || state.home == null || state.away == null) continue;
    out.push({ home: m.home, away: m.away, score: [state.home, state.away] });
  }
  return out;
}

/** Puan durumuna, statik veriye girmemiş biten maçları ve devam eden
    maçların anlık skorlarını uygular. */
function standingsWithFresh(data) {
  const fresh = freshResults(data);
  const ongoing = ongoingMatches(data);
  if (!fresh.length && !ongoing.length) {
    return { rows: data.standings, added: 0, live: new Map(), ongoing: 0 };
  }

  const blank = (team) => ({
    team_id: team.id, team: team.name, short: team.short ?? null,
    played: 0, w: 0, d: 0, l: 0, gf: 0, ga: 0, gd: 0, points: 0,
    xgf: null, xga: null, form: [],
  });

  const build = (matches) => {
    const rows = new Map(data.standings.map((r) => [r.team_id, { ...r, form: [...r.form] }]));
    for (const match of matches) {
      const [hg, ag] = match.score;
      for (const [team, own, other] of [[match.home, hg, ag], [match.away, ag, hg]]) {
        if (!rows.has(team.id)) rows.set(team.id, blank(team));
        const row = rows.get(team.id);
        row.played += 1;
        row.gf += own;
        row.ga += other;
        row.gd = row.gf - row.ga;
        if (own > other) { row.w += 1; row.points += 3; row.form.push("G"); }
        else if (own === other) { row.d += 1; row.points += 1; row.form.push("B"); }
        else { row.l += 1; row.form.push("M"); }
        row.form = row.form.slice(-5);
      }
    }
    const table = [...rows.values()]
      .sort((a, b) => b.points - a.points || b.gd - a.gd || b.gf - a.gf);
    table.forEach((row, i) => { row.rank = i + 1; });
    return table;
  };

  const table = build([...fresh, ...ongoing]);
  // Ok, YALNIZCA devam eden maçların yol açtığı hareketi gösteriyor: karşılaştırma
  // canlı maçlar uygulanmamış tabloya karşı yapılıyor.
  const before = new Map(build(fresh).map((r) => [r.team_id, r.rank]));

  // Rozet gerçek maç skorunu (ev - deplasman) gösteriyor, rengi ise takımın
  // kendi durumundan alıyor: aynı maçtaki iki takımda yazı aynı, renk farklı.
  const live = new Map();
  for (const m of ongoing) {
    const [hg, ag] = m.score;
    live.set(m.home.id, { score: `${hg} - ${ag}`, own: hg, other: ag });
    live.set(m.away.id, { score: `${hg} - ${ag}`, own: ag, other: hg });
  }
  for (const row of table) {
    const info = live.get(row.team_id);
    if (info) info.move = (before.get(row.team_id) ?? row.rank) - row.rank;
  }
  return { rows: table, added: fresh.length, live, ongoing: ongoing.length };
}

function standingsHTML(data, highlight = null) {
  const { rows: table, added, live, ongoing } = standingsWithFresh(data);
  if (!table.length) return `<div class="empty">Bu sezon henüz maç oynanmadı.</div>`;
  const hasXG = table.some((r) => r.xgf !== null);
  const notes = [];
  if (ongoing) {
    notes.push(`${ongoing} maç şu anda oynanıyor; tablo anlık skorlara göre
                sıralandı, oklar bu maçların yol açtığı hareketi gösteriyor.`);
  }
  if (added) {
    notes.push(`${added} yeni biten maç canlı skorlardan eklendi; xG değerleri
                bir sonraki güncellemede gelecek.`);
  }
  const note = notes.length
    ? `<p class="muted" style="margin:.6rem 0 0;font-size:.78rem">
         ${notes.join(" ")}</p>` : "";

  const badge = (info) => {
    if (!info) return "";
    const cls = info.own > info.other ? "win"
      : info.own === info.other ? "draw" : "loss";
    return `<span class="live-score ${cls}">${info.score}</span>`;
  };
  const arrow = (info) => {
    if (!info?.move) return "";
    const up = info.move > 0;
    const diff = Math.abs(info.move);
    return `<span class="rank-move ${up ? "up" : "down"}" title="${diff} sıra ${up ? "yükseldi" : "geriledi"}">${up ? "▲" : "▼"}${diff}</span>`;
  };

  const rows = table.map((r) => {
    const rowCls = [
      r.team_id === highlight ? "me" : "",
      live.has(r.team_id) ? "is-live" : "",
    ].filter(Boolean).join(" ");
    return `
    <tr${rowCls ? ` class="${rowCls}"` : ""}>
      <td class="rank">${r.rank}${arrow(live.get(r.team_id))}</td>
      <td><div class="stand-team"><span class="team-cell" data-team="${esc(r.team_id)}">${crest(r.team_id)}${esc(r.team)}</span>${badge(live.get(r.team_id))}</div></td>
      <td>${r.played}</td>
      <td class="c-wdl">${r.w}</td><td class="c-wdl">${r.d}</td><td class="c-wdl">${r.l}</td>
      <td class="c-goals">${r.gf}:${r.ga}</td><td>${r.gd > 0 ? "+" : ""}${r.gd}</td>
      ${hasXG ? `<td class="c-xg">${r.xgf ?? "—"}</td><td class="c-xg">${r.xga ?? "—"}</td>` : ""}
      <td class="c-form">${formPills(r.form)}</td><td class="pts">${r.points}</td>
    </tr>`;
  }).join("");

  const podiumHTML = table.length >= 3 ? (() => {
    const top3 = [
      { row: table[0], pos: 1, label: "LİDER", cls: "t1" },
      { row: table[1], pos: 2, label: "2. SIRA", cls: "t2" },
      { row: table[2], pos: 3, label: "3. SIRA", cls: "t3" },
    ];
    return `
      <section class="top3-strip" aria-label="Lig ilk 3">
        ${top3.map(({ row, pos, label, cls }) => {
          const info = live.get(row.team_id);
          const liveBadge = badge(info);
          const gap = pos === 1
            ? (table[1] ? `+${row.points - table[1].points} puan fark` : "")
            : `-${table[0].points - row.points} puan`;
          return `
            <a class="top3-card ${cls}${row.team_id === highlight ? " is-me" : ""}"
               href="#/takim/${encodeURIComponent(row.team_id)}">
              <div class="t3-wm" aria-hidden="true">${crest(row.team_id, "t3-wm-img")}</div>
              <div class="t3-top">
                <span class="t3-rank"><b>#${pos}</b> ${label}</span>
                <span class="t3-pts"><strong>${row.points}</strong><small>P</small></span>
              </div>
              <div class="t3-main">
                ${crest(row.team_id, "t3-crest")}
                <div class="t3-info">
                  <b class="t3-name">${esc(row.team)}</b>
                  <span class="t3-meta">${row.w}G · ${row.d}B · ${row.l}M · ${row.gd > 0 ? "+" : ""}${row.gd} Av</span>
                </div>
              </div>
              <div class="t3-foot">
                <span class="t3-form">${formPills(row.form)}</span>
                <span class="t3-gap">${liveBadge || esc(gap)}</span>
              </div>
            </a>`;
        }).join("")}
      </section>`;
  })() : "";

  return `${podiumHTML}<section class="card"><div class="table-scroll"><table>
    <thead><tr>
      <th>#</th><th>Takım</th><th>O</th>
      <th class="c-wdl">G</th><th class="c-wdl">B</th><th class="c-wdl">M</th>
      <th class="c-goals">A:Y</th><th>Av</th>
      ${hasXG ? '<th class="c-xg">xG</th><th class="c-xg">xGA</th>' : ""}
      <th class="c-form">Form</th><th>P</th>
    </tr></thead><tbody>${rows}</tbody>
  </table></div>${note}</section>`;
}

/** Sonuçlar hafta hafta; haftalar oklarla kaydırılabilen bir şeritte. */
function resultsHTML(data) {
  // Statik veriye henüz girmemiş biten maçlar canlı skorlardan ekleniyor:
  // pipeline üç saatte bir çalıştığı için o aralıkta biten hafta sonuçlarda
  // hiç görünmüyordu.
  const all = [...freshResults(data), ...data.results];
  if (!all.length) return `<div class="empty">Bu sezon henüz maç oynanmadı.</div>`;

  const weeks = new Map();
  for (const r of all) {
    const key = r.round ?? 0;
    if (!weeks.has(key)) weeks.set(key, []);
    weeks.get(key).push(r);
  }
  const ordered = [...weeks.keys()].sort((a, b) => a - b);
  const selected = weeks.has(state.week) ? state.week : ordered[ordered.length - 1];

  const index = ordered.indexOf(selected);

  /* Seçili hafta ortada ve büyük, komşular küçülerek soluklaşıyor. Uzaklık
     burada hesaplanıp niteliğe yazılıyor: CSS "kaçıncı komşu" diye bir şey
     bilmiyor ve seçili öğe listenin herhangi bir yerinde olabiliyor. */
  const chips = ordered.map((w, i) => {
    const dist = Math.min(Math.abs(i - index), 2);
    const count = (weeks.get(w) ?? []).length;
    return `
    <button class="week-chip" type="button" data-week="${w}"
            data-dist="${dist}" aria-pressed="${w === selected}">
      <span class="wc-title">${w === 0 ? "Diğer" : `${w}. Hafta`}</span>
      <span class="wc-count">${count} maç</span>
    </button>`;
  }).join("");

  // Nokta göstergesi: kaç hafta var ve neredeyiz. Çok fazla hafta olunca
  // noktalar okunmaz hale geliyor, o yüzden 24'ten sonrası gizleniyor.
  const dots = ordered.length > 1 && ordered.length <= 24
    ? `<div class="week-dots" aria-hidden="true">${ordered
        .map((w, i) => `<i class="${i === index ? "on" : ""}"></i>`).join("")}</div>`
    : "";
  const nav = (dir, label, disabled) => `
    <button class="strip-nav" type="button" data-weeknav="${dir}" ${disabled ? "disabled" : ""}
            aria-label="${label}">${dir < 0 ? "‹" : "›"}</button>`;

  const list = (weeks.get(selected) ?? []).slice()
    .sort((a, b) => a.kickoff.localeCompare(b.kickoff));
  const days = groupByDay(list).map(([, dayList]) => `
    <div class="date-head">${esc(dayLabel(dayList[0].kickoff))}</div>
    <div class="match-list">${dayList.map(resultRow).join("")}</div>`).join("");

  return `
    <div class="week-bar">
      ${nav(-1, "Önceki hafta", index <= 0)}
      <div class="weeks" role="group" aria-label="Hafta seçimi">${chips}</div>
      ${nav(1, "Sonraki hafta", index >= ordered.length - 1)}
    </div>
    ${dots}
    ${days}`;
}

function formPills(form) {
  if (!form?.length) return '<span class="muted">—</span>';
  return `<div class="pills">${form.map((f) => `<span class="pill ${f}">${f}</span>`).join("")}</div>`;
}

function barsHTML(probs, market, metrics) {
  const info = reliability(metrics, market.key);
  const best = probs.indexOf(Math.max(...probs));
  const badge = info === null ? ""
    : info.reliable
      ? `<span class="badge">ölçüldü · baseline'dan %${(info.skill * 100).toFixed(1)} iyi</span>`
      : `<span class="badge weak">taban orandan farkı yok</span>`;

  const rows = probs.map((v, i) => `
    <div class="bar-row">
      <span>${esc(market.labels[i])}</span>
      <div class="bar-track">
        <div class="bar-fill ${i === best ? market.fills[i] : ""}" style="width:${(v * 100).toFixed(1)}%"></div>
      </div>
      <span class="bar-pct">%${pct(v)}</span>
    </div>`).join("");

  const warning = info && !info.reliable ? `
    <p class="note">Geriye dönük ölçümde bu market, sabit taban oranı söylemekten
      daha iyi sonuç vermedi (${info.n} maç). Rakamlar model çıktısı olarak
      duruyor ama üzerine karar kurma.</p>` : "";

  return `<section class="card">
    <h2>${esc(market.title)} ${badge}</h2>
    <div class="bars">${rows}</div>
    ${warning}
  </section>`;
}

/** İki takımın aynı ölçüsünü ortadan iki yana büyüyen çubuklarla kıyaslar. */
function compareRow(label, a, b) {
  const fmt = (v) => (v == null ? "—" : v);
  if (a == null || b == null) {
    return `<div class="compare-row">
      <span class="v">${fmt(a)}</span><div></div>
      <span class="lbl">${esc(label)}</span><div></div>
      <span class="v r">${fmt(b)}</span></div>`;
  }
  const total = a + b;
  const share = total > 0 ? (a / total) * 100 : 50;
  return `<div class="compare-row">
    <span class="v">${a}</span>
    <div class="cmp-track left"><div class="cmp-fill" style="width:${share.toFixed(1)}%"></div></div>
    <span class="lbl">${esc(label)}</span>
    <div class="cmp-track right"><div class="cmp-fill" style="width:${(100 - share).toFixed(1)}%"></div></div>
    <span class="v r">${b}</span></div>`;
}

/** Geri bağlantısı: gelinen listeye döner. Doğrudan bağlantıyla açılmışsa
    (elimizde kaynak yoksa) maçın ligine düşer. */
function backLink(data) {
  const sameLeague = lastList.league === data.league;
  const href = lastList.href;
  const label = sameLeague ? data.name : lastList.label;
  const logo = sameLeague || lastList.league ? leagueLogo(lastList.league ?? data.league) : "";
  return `<a class="back" href="${href}"><span class="arrow">←</span>${logo}${esc(label)}</a>`;
}

/** Model olasılıkları ile bahis piyasasının fiyatladığı olasılıkları
    yan yana koyar ve beklenen değeri (EV) gösterir. */
function marketHTML(match) {
  const mk = match.market;
  if (!mk) return "";
  const labels = ["1 · Ev", "X · Beraberlik", "2 · Deplasman"];
  const model = match.markets.result;

  const rows = labels.map((label, i) => {
    const ev = mk.ev[i];
    const cls = ev > 0 ? "pos" : "";
    return `<tr>
      <td>${esc(label)}</td>
      <td>%${pct(model[i])}</td>
      <td>%${pct(mk.probs[i])}</td>
      <td>${mk.best_odds[i].toFixed(2)}</td>
      <td class="${cls}">${ev > 0 ? "+" : ""}${(ev * 100).toFixed(1)}%</td>
    </tr>`;
  }).join("");

  const edges = mk.ev.filter((v) => v > 0).length;
  return `<section class="card">
    <h2>Model ve piyasa
      <span class="badge">${mk.bookmakers} bahisçi · marj %${(mk.margin * 100).toFixed(1)}</span>
    </h2>
    <div class="table-scroll"><table class="table-metrics market-table">
      <thead><tr><th>Sonuç</th><th>Model</th><th>Piyasa</th><th>En iyi oran</th><th>EV</th></tr></thead>
      <tbody>${rows}</tbody>
    </table></div>
    <p class="note">
      Piyasa sütunu, ${mk.bookmakers} bahisçinin oranlarından kâr marjı
      temizlenerek hesaplandı. EV pozitifse model o sonuca piyasanın
      fiyatladığından daha yüksek ihtimal veriyor demektir.
      ${edges ? "" : "Bu maçta modelin piyasadan ayrıştığı bir sonuç yok."}
      <strong>Bu bir kâr vaadi değil:</strong> modelin bahis piyasasını gerçekten
      geçip geçmediği tahminler sonuçlandıkça ölçülüyor ve
      <a href="#/model">açıkça yayınlanıyor</a>.
    </p>
  </section>`;
}

/* ─── Maç akışı ve istatistikler ─────────────────────────────────────────
   Hem canlı hem oynanmış maçlarda gösteriliyor. Veri worker'dan geliyor:
   canlı maçta FotMob maç kimliği elimizde (canlı listeden), oynanmışta yok --
   o yüzden worker maçı tarih + takım kimliğiyle de bulabiliyor.

   Sayfa bu çağrıyı BEKLEMİYOR: önce boş bir yer tutucu basılıyor, veri
   gelince dolduruluyor. Aksi halde proxy yavaşken maç sayfası hiç açılmıyordu. */

/** Başlamış maçta iki sekme: olan biten ve tahmin. Maç oynanırken önce
    olasılık tablosunu göstermek yanlış sıra; oynanmamış maçta ise
    gösterilecek başka bir şey yok, sekme de çıkmıyor. */
function matchTabs(base, tab, started = true) {
  const tabsList = started
    ? [["", "Maç"], ["kadro", "Kadro"], ["tahmin", "Tahmin"]]
    : [["tahmin", "Tahmin"], ["kadro", "Kadro"]];
  const items = tabsList.map(([slug, label]) => {
    const isTahminUpcoming = !started && slug === "tahmin";
    const href = isTahminUpcoming ? base : (slug ? `${base}/${slug}` : base);
    const isCurrent = isTahminUpcoming
      ? (!tab || tab === "tahmin")
      : ((tab ?? "") === slug);
    const current = isCurrent ? ' aria-current="page"' : "";
    return `<a class="tab" href="${href}"${current}>${label}</a>`;
  }).join("");
  return `<nav class="tabs match-tabs">${items}</nav>`;
}

/** Worker sorgusu: maç detayını hangi adresle isteyeceğimiz. */
function detailQuery(match) {
  const live = liveData.get(liveKey(match) ?? "");
  if (live?.matchId) return `matchId=${encodeURIComponent(live.matchId)}`;
  if (match.home?.fm && match.away?.fm) {
    return `date=${fotmobDay(match.kickoff)}&home=${encodeURIComponent(match.home.fm)}`
      + `&away=${encodeURIComponent(match.away.fm)}`
      + (match.league ? `&league=${encodeURIComponent(match.league)}` : "");
  }
  return null;
}

/* Tahmin sayfasındaki H2H yuvası. Maç akışı/istatistik yuvasıyla AYNI
   worker yanıtını kullanıyor ve yanıt önbellekli, yani bu blok ek istek
   doğurmuyor. */
function h2hSlot(match) {
  const query = detailQuery(match);
  if (!query) return "";
  const names = JSON.stringify({ home: { name: match.home.name, stats: match.home.stats },
                                 away: { name: match.away.name, stats: match.away.stats } });
  return `<div id="match-h2h" data-query="${esc(query)}"
               data-match="${esc(names)}"><div class="empty" role="status">
               Maç verileri yükleniyor…</div></div>`;
}

function detailSlot(match, tab) {
  const query = detailQuery(match);
  if (!query) return "";
  const key = liveKey(match);
  // Kadro başlıklarında takım adı gerekiyor; yer tutucuda taşınıyor ki
  // dolduran fonksiyonun maçı yeniden bulmasına gerek kalmasın.
  const names = JSON.stringify({ home: { name: match.home.name, stats: match.home.stats },
                                 away: { name: match.away.name, stats: match.away.stats } });
  const loading = tab === "kadro" ? "Maç bilgileri yükleniyor…" : "Canlı istatistikler yükleniyor…";
  return `<div id="match-detail" data-query="${esc(query)}"
               ${key ? `data-live-key="${esc(key)}"` : ""}
               data-match="${esc(names)}" data-tab="${esc(tab ?? "")}">
               <div class="empty" role="status">${loading}</div></div>`;
}

/** Dakikalar ortada, ev sahibi olayları solda, deplasman sağda. Hangi tarafın
    olayı olduğu satırın hangi yanında durduğundan anlaşılıyor. */
function timelineHTML(timeline) {
  if (!timeline?.length) return "";

  // Olayları dakika ve uzatma dakikasına göre kesin kronolojik sıraya diz
  const sorted = timeline.map((event) => ({ ...event })).sort((a, b) => {
    const ma = Number(a.m) || 0;
    const mb = Number(b.m) || 0;
    if (ma !== mb) return ma - mb;
    const aa = Number(a.add) || 0;
    const ab = Number(b.add) || 0;
    return aa - ab;
  });

  // Skorları 0-0'dan itibaren birikimli hesapla; böylece canlı maçta ileriye bakma hataları
  // (ilk gol yanında 2-0 yazması veya sonradan 0-0'a dönmesi) tamamen engellenir
  let runningHome = 0;
  let runningAway = 0;
  for (const e of sorted) {
    if (e.t === "gol") {
      if (Array.isArray(e.score) && e.score.length >= 2
          && e.score.slice(0, 2).every(Number.isFinite)) {
        [runningHome, runningAway] = e.score;
      } else {
        // FotMob's home flag is the side credited with the goal, including
        // own goals; the own-goal marker only describes who scored it.
        if (e.home) runningHome += 1;
        else runningAway += 1;
        e.score = [runningHome, runningAway];
      }
    } else if (e.t === "devre") {
      if (Array.isArray(e.score) && e.score.length >= 2
          && e.score.slice(0, 2).every(Number.isFinite)) {
        [runningHome, runningAway] = e.score;
      } else {
        e.score = [runningHome, runningAway];
      }
    }
  }

  const rows = sorted.map((e) => {
    if (e.t === "devre") {
      const label = e.label === "HT" ? "İY" : e.label === "FT" ? "MS" : esc(e.label);
      return `<div class="tl-band">${label} ${e.score[0]} - ${e.score[1]}</div>`;
    }
    if (e.t === "uzatma") {
      return e.mins ? `<div class="tl-band soft">+${e.mins} dakika uzatma</div>` : "";
    }
    const body = eventBody(e);
    if (!body) return "";
    const minute = e.add ? `${e.m}+${e.add}'` : `${e.m}'`;
    return `<div class="tl-row">
      <div class="tl-side left">${e.home ? body : ""}</div>
      <div class="tl-min">${minute}</div>
      <div class="tl-side right">${e.home ? "" : body}</div>
    </div>`;
  });
  return `<section class="card">
    <h2>Maç akışı</h2>
    <div class="timeline">${rows.join("")}</div>
  </section>`;
}

/* VAR kararlarının Türkçesi. Listede olmayan bir karar gelirse FotMob'un
   kendi İngilizce metni gösteriliyor: çevrilmemiş göstermek, hiç
   göstermemekten iyi. Sözlük gerçek maçlardan toplandı. */
const VAR_WORDS = {
  var_goal_cancelled: "gol iptal",
  var_goal_awarded: "gol verildi",
  var_goal_confirmed: "gol onaylandı",
  var_penalty_cancelled: "penaltı iptal",
  var_penalty_awarded: "penaltı verildi",
  var_penalty_confirmed: "penaltı onaylandı",
  var_penalty_miss_retake: "penaltı tekrarlanacak",
  var_red_card_given: "kırmızı kart",
  var_red_card_cancelled: "kırmızı kart iptal",
  var_card_upgrade: "kart yükseltildi",
  offside: "ofsayt",
  no_offside: "ofsayt yok",
  foul: "faul",
  no_foul: "faul yok",
  handball: "el",
  no_handball: "el yok",
};

function varText(e) {
  const parts = (e.keys ?? []).map((key, i) => VAR_WORDS[key] ?? e.words?.[i] ?? key);
  if (parts.length) return parts.join(" · ");
  // Karar henüz verilmemiş: canlı maçta hakem ekrana giderken bu durum
  // birkaç dakika sürüyor.
  return e.pending ? "inceleniyor" : "";
}

function eventBody(e) {
  if (e.t === "gol") {
    const marks = `${e.pen ? " (P)" : ""}${e.own ? " (KK)" : ""}`;
    const score = e.score ? `<b class="tl-score">${e.score[0]} - ${e.score[1]}</b>` : "";
    return `<span class="tl-ico" aria-hidden="true">⚽</span>`
      + `<span class="tl-name">${esc(e.name)}${marks}</span>${score}`;
  }
  if (e.t === "kart") {
    const title = e.card === "ikinci" ? "İkinci sarıdan kırmızı"
      : e.card === "kirmizi" ? "Kırmızı kart" : "Sarı kart";
    return `<span class="tl-card ${e.card}" title="${title}"></span>`
      + `<span class="tl-name">${esc(e.name)}</span>`;
  }
  if (e.t === "degisiklik") {
    // Okların kendisi zaten değişikliği anlatıyor; ayrıca simge koymak
    // satırı gereksiz kalabalıklaştırıyordu.
    return `<span class="tl-name"><i class="in">${esc(e.in)}</i>`
      + `<i class="out">${esc(e.out)}</i></span>`;
  }
  if (e.t === "var") {
    const what = varText(e);
    return `<span class="tl-var">VAR</span>`
      + `<span class="tl-name">${esc(e.name)}`
      + (what ? `<i class="tl-why">${esc(what)}</i>` : "") + `</span>`;
  }
  return "";
}

/** Çubuk, iki takımın payını gösteriyor. Sayısal olmayan değerlerde
    ("562 (89%)") baştaki sayı alınıyor; alınamazsa çubuk çizilmiyor. */
function statsHTML(stats, match, cornerStats) {
  if (!stats?.length && !match?.home?.stats && !match?.away?.stats
      && !cornerStats?.all && !cornerStats?.first) return "";
  const rows = (stats ?? []).map((s) => {
    const h = Number.parseFloat(s.home), a = Number.parseFloat(s.away);
    const total = (Number.isFinite(h) ? h : 0) + (Number.isFinite(a) ? a : 0);
    const share = Number.isFinite(h) && Number.isFinite(a) && total > 0
      ? (h / total) * 100 : null;
    return `<div class="stat-row">
      <div class="stat-head"><b>${esc(s.home)}</b>
        <span>${esc(s.label)}</span><b>${esc(s.away)}</b></div>
      ${share === null ? "" : `<div class="stat-bar"><i style="width:${share.toFixed(1)}%"></i></div>`}
    </div>`;
  }).join("");

  const hs = match?.home?.stats ?? {};
  const as = match?.away?.stats ?? {};
  const hTotal = hs.corners, aTotal = as.corners;
  const hFirst = hs.ht_corners, aFirst = as.ht_corners;
  const predictedTotal = hTotal != null && aTotal != null ? hTotal + aTotal : null;
  const predictedFirst = hFirst != null && aFirst != null ? hFirst + aFirst : null;

  let prediction = "";
  if (hTotal != null || aTotal != null || hFirst != null || aFirst != null
      || predictedTotal != null || predictedFirst != null
      || cornerStats?.all || cornerStats?.first) {
    prediction = `<section class="card corner-card">
      <h2>Korner tahmini <span class="badge soft">son 10 maç</span></h2>
      <div class="corner-grid">
        <div><b>${esc(match.home.name)}</b><span>Toplam ${hTotal != null ? hTotal.toFixed(1) : "-"} / İY ${hFirst != null ? hFirst.toFixed(1) : "-"}</span></div>
        <div><b>${esc(match.away.name)}</b><span>Toplam ${aTotal != null ? aTotal.toFixed(1) : "-"} / İY ${aFirst != null ? aFirst.toFixed(1) : "-"}</span></div>
        <div class="corner-pred"><b>Maç tahmini</b><span>${predictedTotal != null || predictedFirst != null
          ? `Toplam ${predictedTotal != null ? predictedTotal.toFixed(1) : "-"} · İlk yarı ${predictedFirst != null ? predictedFirst.toFixed(1) : "-"}`
          : "Geçmiş korner verisi henüz yeterli değil"}</span></div>
      </div>
      ${cornerStats?.all || cornerStats?.first ? `<div class="corner-live">
        ${cornerStats.all ? `<span>Canlı toplam: <b>${esc(cornerStats.all[0])}-${esc(cornerStats.all[1])}</b></span>` : ""}
        ${cornerStats.first ? `<span>İlk yarı: <b>${esc(cornerStats.first[0])}-${esc(cornerStats.first[1])}</b></span>` : ""}
      </div>` : ""}
    </section>`;
  }

  return `<section class="card"><h2>İstatistikler</h2>
    ${rows || `<div class="empty">Canlı istatistikler henüz paylaşılmadı.</div>`}
  </section>${prediction}`;
}

/** Dual olasılık çubuğu (ALT / ÜST veya YOK / VAR). */
function dualGaugeHTML(leftLabel, leftProb, rightLabel, rightProb, cls = "") {
  const lp = Math.max(0, Math.min(1, leftProb));
  const rp = Math.max(0, Math.min(1, rightProb));
  const rightWins = rp >= lp;
  return `
    <div class="dg-wrap${cls ? " " + cls : ""}">
      <div class="dg-labels">
        <span class="${!rightWins ? "win" : ""}">${esc(leftLabel)} <b>%${pct(lp)}</b></span>
        <span class="${rightWins ? "win" : ""}">${esc(rightLabel)} <b>%${pct(rp)}</b></span>
      </div>
      <div class="dg-bar" role="img" aria-label="${esc(leftLabel)} %${pct(lp)}, ${esc(rightLabel)} %${pct(rp)}">
        <i class="dg-left${!rightWins ? " win" : ""}" style="width:${(lp * 100).toFixed(1)}%"></i>
        <i class="dg-right${rightWins ? " win" : ""}" style="width:${(rp * 100).toFixed(1)}%"></i>
      </div>
    </div>`;
}

/** Sekmesiz, tek bakışta okunan 2 sütunlu Korner paneli:
    Üstte 3'lü KPI özeti, ortada Maç Toplamı (+İY) ve Takım Kornerleri yan yana,
    altta Kim daha çok korner kullanır çubuğu. */
function cornerPredictionHTML(match) {
  const cm = computeCornerMarkets(match);
  const homeName = match.home.short || match.home.name;
  const awayName = match.away.short || match.away.name;

  if (!cm || (cm.total == null && cm.home == null && cm.away == null)) {
    return `<section class="card corner-studio" data-pred-panel="corners" hidden>
      <h2>Korner tahminleri <span class="badge soft">son 10 maç</span></h2>
      <div class="empty">Bu lig / maç için geçmiş korner istatistiği henüz toplanmadı.</div>
    </section>`;
  }

  // Maç toplamı için ana baraj etrafında 4 temiz satır
  const totalCenter = cm.total != null ? Math.round(cm.total) - 0.5 : 9.5;
  const totalWindow = [totalCenter - 1, totalCenter, totalCenter + 1, totalCenter + 2]
    .filter((l) => l >= 5.5 && l <= 13.5);

  const totalRows = cm.total != null ? totalWindow.map((line) => {
    const ov = poissonOver(cm.total, line);
    const un = Math.max(0, 1 - ov);
    const overWins = ov >= un;
    const isMain = line === totalCenter;
    return `
      <div class="ct-row compact${isMain ? " main" : ""}">
        <div class="ct-line"><b>${line}</b>${isMain ? '<span class="ct-tag">Ana</span>' : ""}</div>
        <div class="ct-cell${!overWins ? " win-under" : ""}"><span>Alt</span><b>%${pct(un)}</b></div>
        <div class="ct-cell${overWins ? " win-over" : ""}"><span>Üst</span><b>%${pct(ov)}</b></div>
      </div>`;
  }).join("") : "";

  const htStrip = cm.htTotal != null ? `
    <div class="ck-ht-strip">
      <span class="ck-ht-lbl">İlk Yarı (${cm.htTotal.toFixed(1)})</span>
      <div class="ck-ht-pills">
        ${[3.5, 4.5, 5.5].map((line) => {
          const ov = poissonOver(cm.htTotal, line);
          const isOver = ov >= 0.5;
          return `<span class="ck-mini-pill ${isOver ? "over" : "under"}">
            <b>${line}</b> ${isOver ? "Üst" : "Alt"} %${pct(isOver ? ov : 1 - ov)}
          </span>`;
        }).join("")}
      </div>
    </div>` : "";

  const teamCornerBlock = (side, teamObj, val, htVal) => {
    if (val == null) return "";
    const tName = teamObj.short || teamObj.name;
    const center = Math.max(2.5, Math.min(6.5, Math.round(val) - 0.5));
    const lines = [center - 1, center, center + 1].filter((l) => l >= 1.5 && l <= 7.5);
    return `
      <div class="ck-team-box ${side}">
        <div class="ck-team-head">
          <span class="ck-team-id">${crest(teamObj.id, "cs-tab-crest")}<b>${esc(tName)}</b></span>
          <span class="ck-team-avg"><b>${val.toFixed(1)}</b>${htVal != null ? ` <small>İY ${htVal.toFixed(1)}</small>` : ""}</span>
        </div>
        <div class="ck-team-lines">
          ${lines.map((line) => {
            const ov = poissonOver(val, line);
            const isOver = ov >= 0.5;
            const isMain = line === center;
            return `<div class="ck-tline${isMain ? " main" : ""}">
              <span class="ck-tline-num">${line}</span>
              <span class="ck-tline-side ${isOver ? "over" : "under"}">${isOver ? "Üst" : "Alt"} <b>%${pct(isOver ? ov : 1 - ov)}</b></span>
            </div>`;
          }).join("")}
        </div>
      </div>`;
  };

  const raceHTML = cm.race ? `
    <div class="cs-block cs-race-block">
      <div class="cs-block-head">
        <span>Kim daha çok korner kullanır?</span>
        <small>${esc(homeName)} %${pct(cm.race[0])} · ${esc(awayName)} %${pct(cm.race[2])}</small>
      </div>
      <div class="prob-bar cs-race-bar" role="img"
           aria-label="${esc(homeName)} %${pct(cm.race[0])}, Eşit %${pct(cm.race[1])}, ${esc(awayName)} %${pct(cm.race[2])}">
        <div class="prob-seg home" style="flex:${cm.race[0]}">%${pct(cm.race[0])}</div>
        <div class="prob-seg draw" style="flex:${cm.race[1]}">%${pct(cm.race[1])}</div>
        <div class="prob-seg away" style="flex:${cm.race[2]}">%${pct(cm.race[2])}</div>
      </div>
      <div class="prob-legend">
        <span><i style="background:var(--home)"></i>${esc(homeName)}</span>
        <span><i style="background:var(--draw-1x2)"></i>Eşit</span>
        <span><i style="background:var(--away)"></i>${esc(awayName)}</span>
      </div>
    </div>` : "";

  const hShare = cm.home != null && cm.away != null
    ? Math.round((cm.home / Math.max(0.1, cm.home + cm.away)) * 100)
    : 50;
  const aShare = 100 - hShare;

  const cornerSpotlightHTML = `
    <div class="corner-spotlight">
      <svg class="csp-bg" viewBox="0 0 800 160" preserveAspectRatio="none" aria-hidden="true">
        <defs>
          <linearGradient id="cspArcL" x1="0" y1="1" x2="1" y2="0">
            <stop offset="0%" stop-color="rgba(96,165,250,.55)"/>
            <stop offset="100%" stop-color="rgba(96,165,250,0)"/>
          </linearGradient>
          <linearGradient id="cspArcR" x1="1" y1="1" x2="0" y2="0">
            <stop offset="0%" stop-color="rgba(248,113,113,.55)"/>
            <stop offset="100%" stop-color="rgba(248,113,113,0)"/>
          </linearGradient>
        </defs>
        <!-- Taktik ceza sahası & altıpas çizgileri -->
        <rect x="240" y="0" width="320" height="72" fill="none" stroke="rgba(255,255,255,.06)" stroke-width="1.2"/>
        <rect x="325" y="0" width="150" height="28" fill="none" stroke="rgba(255,255,255,.06)" stroke-width="1.2"/>
        <path d="M352 72 A 56 56 0 0 0 448 72" fill="none" stroke="rgba(255,255,255,.06)" stroke-width="1.2"/>
        <circle cx="400" cy="48" r="2.5" fill="rgba(53,201,138,.32)"/>
        <!-- Sol & sağ köşe yayları -->
        <path d="M0 116 A 44 44 0 0 1 44 160" fill="none" stroke="rgba(96,165,250,.32)" stroke-width="1.6"/>
        <path d="M800 116 A 44 44 0 0 0 756 160" fill="none" stroke="rgba(248,113,113,.32)" stroke-width="1.6"/>
        <!-- Köşe gönderi direkleri ve bayraklar -->
        <g class="csp-flag-l">
          <line x1="12" y1="154" x2="12" y2="112" stroke="rgba(255,255,255,.55)" stroke-width="1.8" stroke-linecap="round"/>
          <polygon points="13,113 30,120 13,127" fill="rgba(96,165,250,.72)"/>
        </g>
        <g class="csp-flag-r">
          <line x1="788" y1="154" x2="788" y2="112" stroke="rgba(255,255,255,.55)" stroke-width="1.8" stroke-linecap="round"/>
          <polygon points="787,113 770,120 787,127" fill="rgba(248,113,113,.72)"/>
        </g>
        <!-- Korner ortası yörünge yayları (soldan ve sağdan ceza sahasına) -->
        <path class="csp-traj l" d="M22 146 Q 190 22 394 48" fill="none" stroke="url(#cspArcL)" stroke-width="1.8" stroke-dasharray="6 6"/>
        <path class="csp-traj r" d="M778 146 Q 610 22 406 48" fill="none" stroke="url(#cspArcR)" stroke-width="1.8" stroke-dasharray="6 6"/>
      </svg>
      <div class="csp-grid">
        <div class="csp-team home">
          ${crest(match.home.id, "csp-crest")}
          <div class="csp-meta">
            <span class="csp-name">${esc(homeName)}</span>
            <strong>${cm.home != null ? cm.home.toFixed(1) : "—"}</strong>
            <small>${cm.htHome != null ? `İY ${cm.htHome.toFixed(1)}` : "takım ort."}${cm.home != null && cm.away != null ? ` · %${hShare}` : ""}</small>
          </div>
        </div>
        <div class="csp-center">
          <span class="csp-kicker">BEKLENEN TOPLAM KORNER</span>
          <strong class="csp-total">${cm.total != null ? cm.total.toFixed(1) : "—"}</strong>
          <small>${cm.htTotal != null ? `İlk yarı beklentisi ${cm.htTotal.toFixed(1)}` : "maç toplamı"}</small>
          ${cm.home != null && cm.away != null ? `
            <div class="csp-bar" aria-hidden="true">
              <i class="home" style="width:${hShare}%"></i>
              <i class="away" style="width:${aShare}%"></i>
            </div>` : ""}
        </div>
        <div class="csp-team away">
          <div class="csp-meta">
            <span class="csp-name">${esc(awayName)}</span>
            <strong>${cm.away != null ? cm.away.toFixed(1) : "—"}</strong>
            <small>${cm.htAway != null ? `İY ${cm.htAway.toFixed(1)}` : "takım ort."}${cm.home != null && cm.away != null ? ` · %${aShare}` : ""}</small>
          </div>
          ${crest(match.away.id, "csp-crest")}
        </div>
      </div>
    </div>`;

  return `<section class="card corner-studio" data-pred-panel="corners" hidden>
    ${cornerSpotlightHTML}

    <div class="ck-dual-grid">
      <div class="cs-block">
        <div class="cs-block-head">
          <span>Maç toplamı Alt / Üst</span>
          <small>son 10 maç</small>
        </div>
        <div class="ct-table compact">${totalRows}</div>
        ${htStrip}
      </div>

      <div class="cs-block">
        <div class="cs-block-head">
          <span>Takım kornerleri</span>
          <small>takım bazlı barajlar</small>
        </div>
        <div class="ck-teams-stack">
          ${teamCornerBlock("home", match.home, cm.home, cm.htHome)}
          ${teamCornerBlock("away", match.away, cm.away, cm.htAway)}
        </div>
      </div>
    </div>

    ${raceHTML}
  </section>`;
}

/* Kadrolar. Oynanmamış maçta FotMob tahmini 11'i veriyor; bunu kesin
   kadro gibi göstermek yanlış olur, o yüzden başlıkta hangisi olduğu
   yazıyor. */
const LINEUP_KIND = {
  standard: "Resmi İlk 11",
  confirmed: "Resmi İlk 11",
  predicted: "Muhtemel 11",
  lastStarting11: "Son Maçın 11'i",
};

const OUT_REASON = {
  injury: "sakat",
  suspension: "cezalı",
  suspended: "cezalı",
  national: "milli takımda",
  other: "yok",
};

function playerRow(p, side) {
  const no = p.no ? `<span class="pl-no">${esc(String(p.no))}</span>` : "";
  const cap = p.cap ? `<span class="pl-cap" title="Kaptan">K</span>` : "";
  return `<li class="pl ${side}">${no}<span class="pl-name">${esc(p.n)}</span>${cap}</li>`;
}

/* Saha görünümü. Koordinatlar FotMob'dan geliyor, formasyon dizisinden
   türetilmiyor — türetseydik "4-2-3-1" gibi belirsiz dizilişlerde oyuncular
   yanlış yere düşerdi.

   Geniş ekranda yatay saha (ev solda, deplasman sağda), dar ekranda dikey
   saha; FotMob iki koordinat sistemini de veriyor ve dar bir ekranda yatay
   saha okunmuyor. */
function pitchHTML(lineup, timeline) {
  const vertical = window.matchMedia("(max-width: 620px)").matches;
  const key = vertical ? "v" : "h";
  const has = (t) => (t?.starters ?? []).some((p) => p[key]);
  if (!has(lineup.home) && !has(lineup.away)) return "";

  // Oyundan çıkanlar akıştan: oyuncunun kendi kaydında bu bilgi yok.
  const off = new Set((timeline ?? [])
    .filter((e) => e.t === "degisiklik" && e.out).map((e) => e.out));

  const mark = (p) => {
    const bits = [];
    if (p.ev?.includes("goal")) bits.push('<i class="pm goal" title="Gol">⚽</i>');
    if (p.ev?.includes("yellowCard")) bits.push('<i class="pm yc" title="Sarı kart"></i>');
    if (p.ev?.includes("redCard")) bits.push('<i class="pm rc" title="Kırmızı kart"></i>');
    if (off.has(p.n)) bits.push('<i class="pm out" title="Oyundan çıktı">▼</i>');
    return bits.length ? `<span class="pm-wrap">${bits.join("")}</span>` : "";
  };

  const dot = (p, side) => {
    const c = p[key];
    if (!c) return "";
    // Dikey koordinatlarda eksenler yer değiştiriyor: yatayda x derinlik ve
    // y yanal konum, dikeyde tam tersi. Ayrımı yapmayınca kaleci sahanın
    // ortasında değil kenarında çıkıyordu.
    const depth = vertical ? c.y : c.x;
    const lateral = vertical ? c.x : c.y;
    // Ev sahibi kendi yarısında; deplasman aynadan yansıtılıyor.
    const along = side === "h" ? depth * 0.5 : 1 - depth * 0.5;
    const across = side === "h" ? lateral : 1 - lateral;
    const [left, top] = vertical ? [across, along] : [along, across];
    return `<div class="pp ${side}" style="left:${(left * 100).toFixed(1)}%;
                 top:${(top * 100).toFixed(1)}%">
      <span class="pp-no">${esc(String(p.no ?? ""))}</span>
      <span class="pp-name">${esc(shortName(p.n))}${p.cap ? '<b>K</b>' : ""}</span>
      ${mark(p)}
    </div>`;
  };

  const dots = [
    ...(lineup.home?.starters ?? []).map((p) => dot(p, "h")),
    ...(lineup.away?.starters ?? []).map((p) => dot(p, "a")),
  ].join("");

  const is3d = state.pitch3d !== false;
  return `<div class="pitch-stage${is3d ? " mode-3d" : ""}">
    <div class="pitch-toolbar">
      <button type="button" class="pitch-3d-btn${is3d ? " on" : ""}" data-pitch-3d aria-pressed="${is3d}">
        <span aria-hidden="true">${is3d ? "◈" : "▢"}</span> ${is3d ? "3D Stadyum" : "2D Saha"}
      </button>
    </div>
    <div class="pitch ${vertical ? "v" : "hz"}${is3d ? " is-3d" : ""}">
      <div class="pitch-lines" aria-hidden="true"></div>${dots}
    </div>
  </div>`;
}

/** "Alexis Mac Allister" -> "A. Mac Allister". Saha dar; tam ad taşıyor. */
function shortName(name) {
  const parts = String(name ?? "").trim().split(/\s+/);
  if (parts.length < 2) return name ?? "";
  return `${parts[0][0]}. ${parts.slice(1).join(" ")}`;
}

function lineupHTML(lineup, match, timeline) {
  if (!lineup?.home?.starters?.length && !lineup?.away?.starters?.length) return "";
  const typeKey = lineup.type ?? "";
  const isConfirmed = typeKey === "standard" || typeKey === "confirmed";
  const isPredicted = typeKey === "predicted";
  const badgeHtml = isConfirmed
    ? `<span class="badge" style="background:var(--accent-soft);color:var(--accent);font-weight:700">✓ Resmi İlk 11</span>`
    : (isPredicted
      ? `<span class="badge" style="background:var(--warn-soft);color:var(--warn);font-weight:700">⏳ Muhtemel 11</span>`
      : (LINEUP_KIND[typeKey] ? `<span class="badge soft">${esc(LINEUP_KIND[typeKey])}</span>` : ""));

  const col = (team, side, name) => {
    if (!team) return "<div></div>";
    return `<div class="lu-col ${side}">
      <div class="lu-head">
        <b>${esc(name)}</b>
        ${team.formation ? `<span class="lu-form">${esc(team.formation)}</span>` : ""}
      </div>
      ${pitch ? "" : `<ul class="lu-list">${
        team.starters.map((p) => playerRow(p, side)).join("")}</ul>`}
      ${team.subs.length ? `<div class="lu-sub-head">Yedekler</div>
        <ul class="lu-list subs">${team.subs.map((p) => playerRow(p, side)).join("")}</ul>` : ""}
      ${team.coach ? `<div class="lu-coach">Teknik direktör · ${esc(team.coach)}</div>` : ""}
    </div>`;
  };

  const renderInjuries = () => {
    const homeOut = lineup.home?.out ?? [];
    const awayOut = lineup.away?.out ?? [];
    if (!homeOut.length && !awayOut.length) return "";

    const teamList = (outs) => {
      if (!outs.length) return `<div class="inj-empty">Bilinen sakat veya cezalı oyuncu yok.</div>`;
      return outs.map(p => {
        const reasonKey = (p.why ?? "").toLowerCase();
        const isSusp = /susp/i.test(reasonKey);
        const isDoubt = /doubt/i.test(p.back ?? "") || /doubt/i.test(reasonKey);
        const badgeCls = isSusp ? "susp" : (isDoubt ? "doubt" : "inj");
        const badgeText = isSusp ? "Cezalı" : (isDoubt ? "Şüpheli" : "Sakat");
        const icon = isSusp ? "🟨" : (isDoubt ? "⚠️" : "🏥");
        const backText = p.back ? `<span class="inj-back">Dönüş: ${esc(p.back)}</span>` : "";
        const trReason = OUT_REASON[p.why] ?? p.why ?? "Eksik";
        return `
          <div class="inj-item ${badgeCls}">
            <div class="inj-top">
              <strong class="inj-name">${esc(p.n)}</strong>
              <span class="inj-badge ${badgeCls}">${icon} ${badgeText}</span>
            </div>
            <div class="inj-bot">
              <span class="inj-reason">${esc(trReason)}</span>
              ${backText}
            </div>
          </div>`;
      }).join("");
    };

    return `
      <section class="card injuries-card">
        <h2>Sakat ve Cezalı Oyuncular</h2>
        <div class="injuries-grid">
          <div class="injuries-col">
            <div class="inj-team-title">${crest(match.home.id, "sm")} ${esc(match.home.name)} <span class="badge soft" style="font-size:.7rem">${homeOut.length} Eksik</span></div>
            ${teamList(homeOut)}
          </div>
          <div class="injuries-col">
            <div class="inj-team-title">${crest(match.away.id, "sm")} ${esc(match.away.name)} <span class="badge soft" style="font-size:.7rem">${awayOut.length} Eksik</span></div>
            ${teamList(awayOut)}
          </div>
        </div>
      </section>`;
  };

  const pitch = pitchHTML(lineup, timeline);

  return `<section class="card">
    <h2>Kadrolar ${badgeHtml}</h2>
    ${pitch}
    <div class="lineups${pitch ? " compact" : ""}">
      ${col(lineup.home, "h", match.home.name)}
      ${col(lineup.away, "a", match.away.name)}
    </div>
  </section>
  ${renderInjuries()}`;
}

/* Karşılıklı geçmiş. Modele katkısı ölçüldü ve yoktu (+%0.01), o yüzden
   tahminde kullanılmıyor; ama kullanıcının merak ettiği şey. */
function h2hHTML(h2h, match) {
  if (!h2h?.matches?.length) return "";
  const total = h2h.w + h2h.d + h2h.l;
  const bar = (n, cls, title) => n
    ? `<div class="h2h-seg ${cls}" style="flex:${n}" title="${title}">${n}</div>` : "";
  const rows = h2h.matches.map((m) => {
    const homeWon = m.s[0] > m.s[1], draw = m.s[0] === m.s[1];
    return `<div class="h2h-row">
      <span class="h2h-date">${esc(m.d.slice(8, 10))}.${esc(m.d.slice(5, 7))}.${esc(m.d.slice(2, 4))}</span>
      <span class="h2h-side ${homeWon ? "won" : ""}">${esc(m.h)}</span>
      <span class="h2h-score ${draw ? "draw" : ""}">${m.s[0]} - ${m.s[1]}</span>
      <span class="h2h-side r ${!homeWon && !draw ? "won" : ""}">${esc(m.a)}</span>
      ${m.c ? `<span class="h2h-comp">${esc(m.c)}</span>` : ""}
    </div>`;
  }).join("");

  return `<section class="card">
    <h2>Karşılıklı geçmiş <span class="badge soft">son ${total} maç</span></h2>
    <div class="h2h-bar">
      ${bar(h2h.w, "w", `${esc(match.home.name)} ${h2h.w} galibiyet`)}
      ${bar(h2h.d, "d", `${h2h.d} beraberlik`)}
      ${bar(h2h.l, "l", `${esc(match.away.name)} ${h2h.l} galibiyet`)}
    </div>
    <div class="h2h-legend">
      <span>${esc(match.home.name)}</span><span>Beraberlik</span><span>${esc(match.away.name)}</span>
    </div>
    <div class="h2h-list">${rows}</div>
  </section>`;
}

let detailBusy = "";
let detailPromise = null;
/* Sekme değişince aynı maçın verisi yeniden isteniyordu; yanıt maç başına
   saklanıyor. Ama devam eden maçta sonsuza kadar saklanamaz: akış ve
   istatistikler sayfayı açtığın andaki halinde donuyordu. Canlı maçta
   kayıt 45 saniye sonra bayat sayılıyor -- worker zaten devam eden maçı 30
   saniye önbellekliyor, yani bu gerçek bir istek maliyeti getirmiyor. */
const DETAIL_LIVE_TTL = 20_000;
const detailCache = new Map();
let detailRetryTimer = null;
let detailRetryQuery = "";

function showDetailStatus(query, message) {
  const current = document.getElementById("match-detail")
    || document.getElementById("match-h2h");
  if (!current || current.dataset.query !== query) return;
  current.innerHTML = `<div class="empty" role="status">${esc(message)}</div>`;
}

function scheduleDetailRetry(query) {
  const slot = document.getElementById("match-detail");
  if (!slot || slot.dataset.query !== query
      || !liveData.get(slot.dataset.liveKey)?.ongoing) return;
  if (detailRetryTimer) clearTimeout(detailRetryTimer);
  detailRetryQuery = query;
  detailRetryTimer = setTimeout(() => {
    detailRetryTimer = null;
    if (detailRetryQuery !== query) return;
    detailRetryQuery = "";
    void fillMatchDetail();
  }, 5_000);
}

async function fillMatchDetail() {
  // İki yuva var: maç sekmesindeki akış/istatistik ve tahmin sekmesindeki
  // H2H. İkisi aynı worker yanıtından besleniyor.
  const slot = document.getElementById("match-detail")
    || document.getElementById("match-h2h")
    || document.getElementById("match-verdict-sync");
  if (!slot || !goalProxy) return;
  const live = liveData.get(slot.dataset.liveKey);
  if (live?.matchId) slot.dataset.query = `matchId=${encodeURIComponent(live.matchId)}`;
  // Anahtar sekmeyi de içeriyor: aynı maçta sekme değişince yeniden
  // çizilmesi gerekiyor.
  const query = `${slot.dataset.query}|${slot.dataset.tab ?? "h2h"}`;
  const cached = detailCache.get(slot.dataset.query);
  const fresh = cached && (!cached.payload?.ongoing
    || Date.now() - cached.at < DETAIL_LIVE_TTL);
  if (detailBusy === query && detailPromise) return detailPromise;
  detailBusy = query;
  const run = (async () => {
  try {
    let payload = fresh ? cached.payload : null;
    if (!payload) {
      const response = await fetchProxy(slot.dataset.query);
      if (!response.ok) {
        console.warn("Maç detayları alınamadı:", response.status);
        showDetailStatus(query.split("|")[0],
          `Maç verisi alınamadı (HTTP ${response.status}); yeniden deneniyor…`);
        scheduleDetailRetry(query.split("|")[0]);
        return;
      }
      payload = await response.json();
      if (detailCache.size > 30) detailCache.delete(detailCache.keys().next().value);
      detailCache.set(slot.dataset.query, { at: Date.now(), payload });
    }
    // Sayfa bu arada değişmiş olabilir.
    const still = document.getElementById("match-detail")
      || document.getElementById("match-h2h")
      || document.getElementById("match-verdict-sync");
    if (!still
        || `${still.dataset.query}|${still.dataset.tab ?? "h2h"}` !== query) return;
    if (detailRetryQuery === slot.dataset.query) {
      clearTimeout(detailRetryTimer);
      detailRetryTimer = null;
      detailRetryQuery = "";
    }
    const match = JSON.parse(still.dataset.match);
    if (still.id === "match-verdict-sync") {
      hydrateResultVerdicts(payload);
      return;
    }
    if (still.id === "match-h2h") {
      still.innerHTML = h2hHTML(payload.h2h, match);
      const homeOuts = payload.lineup?.home?.out?.length || 0;
      const awayOuts = payload.lineup?.away?.out?.length || 0;
      const noticeEl = document.getElementById("injury-notice");
      if (noticeEl && (homeOuts > 0 || awayOuts > 0)) {
        noticeEl.innerHTML = `
          <div class="injury-banner">
            <span class="inj-ico">⚠️</span>
            <div>
              <strong>Kadro & Eksik Raporu:</strong>
              ${homeOuts > 0 ? `<b>${esc(match.home.name)}</b> (${homeOuts} eksik)` : ""}
              ${homeOuts > 0 && awayOuts > 0 ? " · " : ""}
              ${awayOuts > 0 ? `<b>${esc(match.away.name)}</b> (${awayOuts} eksik)` : ""}
              bulunuyor. Eksik oyuncuların tam listesi ve dönüş tarihleri için
              <a href="#/mac/${encodeURIComponent(match.id)}/kadro">Kadro sekmesine</a> bakınız.
            </div>
          </div>`;
      }
      return;
    }
    // Kadro ayrı sekmede; "Maç" sekmesi olan biteni ve istatistikleri
    // gösteriyor. Veri tek çağrıda geldiği için sekme değiştirmek yeni
    // istek doğurmuyor -- worker yanıtı zaten önbellekli.
    still.innerHTML = still.dataset.tab === "kadro"
      ? (lineupHTML(payload.lineup, match, payload.timeline)
         || `<div class="empty">Bu maç için kadro bilgisi yok.</div>`)
      : timelineHTML(payload.timeline) + statsHTML(payload.stats, match, payload.cornerStats)
        + h2hHTML(payload.h2h, match);
  } catch (error) {
    console.warn("Maç detayları alınamadı:", error);
    showDetailStatus(query.split("|")[0], "Maç verisi alınamadı; yeniden deneniyor…");
    scheduleDetailRetry(query.split("|")[0]);
  } finally {
    if (detailBusy === query) {
      detailBusy = "";
      detailPromise = null;
    }
  }
  })();
  detailPromise = run;
  return run;
}

function extractHTScoreFromPayload(payload) {
  if (!payload) return null;
  const tl = Array.isArray(payload.timeline) ? payload.timeline : [];
  const halfEvent = tl.find((e) =>
    e?.t === "devre" && Array.isArray(e.score) && e.score.length >= 2
    && (/^(ht|iy|devre)$/i.test(String(e.label ?? "").trim()) || Number(e.m) === 45)
  ) || tl.find((e) =>
    e?.t === "devre" && Array.isArray(e.score) && e.score.length >= 2
    && !/^(ft|ms|aet|pen)$/i.test(String(e.label ?? "").trim())
  );
  if (halfEvent) {
    const h = Number(halfEvent.score[0]), a = Number(halfEvent.score[1]);
    if (Number.isFinite(h) && Number.isFinite(a)) return [h, a];
  }
  if (Array.isArray(payload.goals)) {
    let h = 0, a = 0;
    for (const g of payload.goals) {
      const m = parseInt(String(g?.minute ?? ""), 10);
      if (Number.isFinite(m) && m <= 45) {
        if (g.home) h += 1;
        else a += 1;
      }
    }
    return [h, a];
  }
  return null;
}

function setVerdictBoxState(box, hit, actualHtml) {
  if (!box) return;
  const badgeEl = box.querySelector(".verdict-badge");
  const actualEl = box.querySelector(".verdict-actual");
  if (actualEl) actualEl.innerHTML = `Gerçek: <b>${actualHtml}</b>`;
  if (hit !== null && badgeEl) {
    box.classList.remove("hit", "miss");
    box.classList.add(hit ? "hit" : "miss");
    badgeEl.removeAttribute("style");
    badgeEl.textContent = hit ? "✓ Tuttu" : "✗ Tutmadı";
  }
}

function hydrateResultVerdicts(payload) {
  const htScore = extractHTScoreFromPayload(payload);
  const htNames = ["İY 1 (Ev)", "İY X (Beraberlik)", "İY 2 (Deplasman)"];
  const HTFT_NAMES = ["1/1","1/X","1/2","X/1","X/X","X/2","2/1","2/X","2/2"];

  const htBox = document.getElementById("verdict-ht-box");
  if (htBox) {
    if (htScore) {
      const [hth, hta] = htScore;
      const htActual = hth > hta ? 0 : hth === hta ? 1 : 2;
      const pick = Number(htBox.dataset.pick);
      setVerdictBoxState(htBox, pick === htActual, `${htNames[htActual]} (${hth}-${hta})`);
    } else {
      setVerdictBoxState(htBox, null, "Veri bulunamadı");
    }
  }

  const ht15Box = document.getElementById("verdict-ht15-box");
  if (ht15Box) {
    if (htScore) {
      const htTotal = htScore[0] + htScore[1];
      const htOver = htTotal > 1.5;
      const pickOver = ht15Box.dataset.pickOver === "1";
      setVerdictBoxState(ht15Box, pickOver === htOver, `İY 1.5 ${htOver ? "ÜST" : "ALT"} (${htTotal} gol)`);
    } else {
      setVerdictBoxState(ht15Box, null, "Veri bulunamadı");
    }
  }

  const htftBox = document.getElementById("verdict-htft-box");
  if (htftBox) {
    if (htScore) {
      const [hth, hta] = htScore;
      const htActual = hth > hta ? 0 : hth === hta ? 1 : 2;
      const ftActual = Number(htftBox.dataset.ft);
      const actualIdx = htActual * 3 + ftActual;
      const pick = Number(htftBox.dataset.pick);
      setVerdictBoxState(htftBox, pick === actualIdx, `İY/MS ${HTFT_NAMES[actualIdx]}`);
    } else {
      setVerdictBoxState(htftBox, null, "Veri bulunamadı");
    }
  }

  hydrateResultCornerVerdict(payload?.cornerStats);
}

function hydrateResultCornerVerdict(cornerStats) {
  const box = document.getElementById("verdict-corner-box");
  if (!box) return;
  const badgeEl = box.querySelector(".verdict-badge");
  const actualEl = box.querySelector(".verdict-actual");
  const pair = (arr) => {
    if (!Array.isArray(arr) || arr.length < 2) return null;
    const h = Number(arr[0]), a = Number(arr[1]);
    return Number.isFinite(h) && Number.isFinite(a) ? [h, a] : null;
  };
  const all = pair(cornerStats?.all);
  const first = pair(cornerStats?.first);
  if (!all) {
    if (actualEl) actualEl.innerHTML = "Gerçek: <b>Veri bulunamadı</b>";
    return;
  }
  const total = all[0] + all[1];
  const htPart = first ? ` · İY ${first[0] + first[1]} (${first[0]}-${first[1]})` : "";
  if (actualEl) {
    actualEl.innerHTML = `Gerçek: <b>${total} korner (${all[0]}-${all[1]})${htPart}</b>`;
  }
  const line = Number(box.dataset.cornerLine);
  if (Number.isFinite(line) && badgeEl) {
    const pickOver = box.dataset.cornerOver === "1";
    const hit = pickOver ? total > line : total < line;
    box.classList.remove("hit", "miss");
    box.classList.add(hit ? "hit" : "miss");
    badgeEl.removeAttribute("style");
    badgeEl.textContent = hit ? "✓ Tuttu" : "✗ Tutmadı";
  }
}

/** Oynanmış maçın sayfası: skor, maç öncesi tahminin tutup tutmadığı,
    maç akışı ve istatistikler. Tahmin sayfasından ayrı çünkü gösterilecek
    şey farklı — olasılıklar artık bir öngörü değil, bir kayıt. */
function viewResult(result, data, meta, tab) {
  const res = result.league || !data?.league
    ? result
    : { ...result, league: data.league };
  const [hg, ag] = res.score;
  setPageTitle(`${res.home.name} - ${res.away.name}`);
  const f = res.forecast;
  const week = res.round ? ` · ${res.round}. Hafta` : "";

  // ── Tüm market tahminleri: skor üzerinden gerçek sonucu hesapla ──────────
  function resultVerdictsHTML(f, hg, ag, lambdas) {
    if (!f) return "";

    // 1X2 gerçek sonucu
    const actualResult = hg > ag ? 0 : hg === ag ? 1 : 2;
    const resultNames = ["Ev sahibi kazanır", "Beraberlik", "Deplasman kazanır"];
    const hit1x2 = actualResult === f.pick;

    // 2.5 Alt/Üst gerçek sonucu
    const totalGoals = hg + ag;
    const over25 = totalGoals > 2;

    // KG gerçek sonucu
    const btts = hg > 0 && ag > 0;

    // Olasılıkları normalize et (string veya array olabilir)
    const rawProbs = f.probs;
    const probs = Array.isArray(rawProbs)
      ? rawProbs.map(Number)
      : (typeof rawProbs === "string"
         ? rawProbs.trim().split(/[\s,]+/).map(Number)
         : [0.33, 0.33, 0.34]);

    // Mevcut veya türetilmiş lambdas
    let effectiveLambdas = lambdas && lambdas.length >= 2 ? lambdas : null;
    if (!effectiveLambdas) {
      const p1 = probs[0] || 0.40, p2 = probs[2] || 0.30;
      const lh = Math.max(0.4, Math.min(3.5, 1.25 * Math.sqrt(p1 / 0.44)));
      const la = Math.max(0.3, Math.min(3.2, 1.05 * Math.sqrt(p2 / 0.30)));
      effectiveLambdas = [lh, la];
    }

    // Markets: result.markets varsa onu al, yoksa lambdas'tan türet
    let markets = result.markets;
    if (!markets || !markets.over_2_5 || !markets.btts) {
      const [lh, la] = effectiveLambdas;
      const lt = lh + la;
      const ou25_under = poisson(lt, 0) + poisson(lt, 1) + poisson(lt, 2);
      const ou25_over = 1 - ou25_under;
      const btts_no = Math.min(0.95, poisson(lh, 0) + poisson(la, 0) - (poisson(lh, 0) * poisson(la, 0)));
      const btts_yes = 1 - btts_no;
      markets = {
        over_2_5: [ou25_under, ou25_over],
        btts: [btts_no, btts_yes],
      };
    }

    const ht = computeHTMarkets(effectiveLambdas);

    const q = detailQuery(res);
    const cachedPayload = q ? detailCache.get(q)?.payload : null;
    const htScore = result.ht_score || extractHTScoreFromPayload(cachedPayload);
    const ftActual = hg > ag ? 0 : hg === ag ? 1 : 2;

    // Her market için bir kutu oluştur
    function verdictBox(title, predictedLabel, hit, prob, actualLabel, attrs = "") {
      const cls = hit === null ? "" : (hit ? "hit" : "miss");
      const badge = hit === null
        ? '<span class="verdict-badge" style="background:var(--surface-3);color:var(--text-muted)">Bekleniyor</span>'
        : `<span class="verdict-badge">${hit ? "✓ Tuttu" : "✗ Tutmadı"}</span>`;
      return `<div class="verdict-box ${cls}"${attrs}>
        <div class="verdict-box-head">
          <span class="verdict-box-title">${title}</span>
          ${badge}
        </div>
        <div class="verdict-main">
          <span>${predictedLabel}</span>
          <span class="muted" style="font-size:.82rem">%${pct(prob)}</span>
        </div>
        <div class="verdict-actual">Gerçek: <b>${actualLabel}</b></div>
      </div>`;
    }

    const boxes = [];

    // 1. 1X2 Maç Sonucu
    boxes.push(verdictBox(
      "Maç Sonucu",
      resultNames[f.pick],
      hit1x2,
      probs[f.pick],
      resultNames[actualResult]
    ));

    // 2. 2.5 Alt / Üst
    if (markets.over_2_5) {
      const ou = markets.over_2_5;
      const pickOver = ou[1] >= ou[0];
      const prob = pickOver ? ou[1] : ou[0];
      const hit = pickOver === over25;
      boxes.push(verdictBox(
        "2.5 Alt / Üst",
        `2.5 ${pickOver ? "ÜST" : "ALT"}`,
        hit,
        prob,
        `2.5 ${over25 ? "ÜST" : "ALT"} (${totalGoals} gol)`
      ));
    }

    // 3. Karşılıklı Gol
    if (markets.btts) {
      const bt = markets.btts;
      const pickBtts = bt[1] >= bt[0];
      const prob = pickBtts ? bt[1] : bt[0];
      const hit = pickBtts === btts;
      boxes.push(verdictBox(
        "Karşılıklı Gol",
        `KG ${pickBtts ? "VAR" : "YOK"}`,
        hit,
        prob,
        `KG ${btts ? "VAR" : "YOK"}`
      ));
    }

    // 4. İY Sonucu (1X2)
    if (ht) {
      const [p1, pX, p2] = ht.ht1x2;
      const bestIdx = p1 >= pX && p1 >= p2 ? 0 : pX >= p2 ? 1 : 2;
      const htNames = ["İY 1 (Ev)", "İY X (Beraberlik)", "İY 2 (Deplasman)"];
      let hit = null;
      let actualLabel = q ? "Yükleniyor…" : "Veri yok";
      if (htScore) {
        const [hth, hta] = htScore;
        const htActual = hth > hta ? 0 : hth === hta ? 1 : 2;
        hit = (bestIdx === htActual);
        actualLabel = `${htNames[htActual]} (${hth}-${hta})`;
      }
      boxes.push(verdictBox(
        "İlk Yarı Sonucu",
        htNames[bestIdx],
        hit,
        ht.ht1x2[bestIdx],
        actualLabel,
        ` id="verdict-ht-box" data-pick="${bestIdx}"`
      ));
    }

    // 5. İY 1.5 Alt / Üst
    if (ht) {
      const over = ht.ht_over_1_5[1] >= ht.ht_over_1_5[0];
      const mainProb = over ? ht.ht_over_1_5[1] : ht.ht_over_1_5[0];
      let hit = null;
      let actualLabel = q ? "Yükleniyor…" : "Veri yok";
      if (htScore) {
        const [hth, hta] = htScore;
        const htTotal = hth + hta;
        const htOver = htTotal > 1.5;
        hit = (over === htOver);
        actualLabel = `İY 1.5 ${htOver ? "ÜST" : "ALT"} (${htTotal} gol)`;
      }
      boxes.push(verdictBox(
        "İY 1.5 Alt / Üst",
        `İY 1.5 ${over ? "ÜST" : "ALT"}`,
        hit,
        mainProb,
        actualLabel,
        ` id="verdict-ht15-box" data-pick-over="${over ? "1" : "0"}"`
      ));
    }

    // 6. İY / MS (İlk Yarı ve Maç Sonucu tahminleriyle uyumlu kombinasyon)
    if (ht) {
      const [p1, pX, p2] = ht.ht1x2;
      const bestHtIdx = p1 >= pX && p1 >= p2 ? 0 : pX >= p2 ? 1 : 2;
      const consistentHtft = bestHtIdx * 3 + f.pick;
      const HTFT_NAMES = ["1/1","1/X","1/2","X/1","X/X","X/2","2/1","2/X","2/2"];
      let hit = null;
      let actualLabel = q ? "Yükleniyor…" : "Veri yok";
      if (htScore) {
        const [hth, hta] = htScore;
        const htActual = hth > hta ? 0 : hth === hta ? 1 : 2;
        const htftActualIdx = htActual * 3 + ftActual;
        hit = (consistentHtft === htftActualIdx);
        actualLabel = `İY/MS ${HTFT_NAMES[htftActualIdx]}`;
      }
      boxes.push(verdictBox(
        "İY / MS",
        `İY/MS ${HTFT_NAMES[consistentHtft]}`,
        hit,
        ht.htft[consistentHtft],
        actualLabel,
        ` id="verdict-htft-box" data-pick="${consistentHtft}" data-ft="${ftActual}"`
      ));
    }

    // 7. Korner (beklenen + maç sonu gerçek korner miktarı)
    const findTeamStats = (team) => {
      if (Number.isFinite(team?.stats?.corners)) return team.stats;
      for (const m of data?.matches ?? []) {
        if (m.home?.id === team?.id && Number.isFinite(m.home?.stats?.corners)) return m.home.stats;
        if (m.away?.id === team?.id && Number.isFinite(m.away?.stats?.corners)) return m.away.stats;
      }
      return team?.stats ?? null;
    };
    const cm = computeCornerMarkets({
      home: { ...res.home, stats: findTeamStats(res.home) },
      away: { ...res.away, stats: findTeamStats(res.away) },
    });
    const cachedCorners = cachedPayload?.cornerStats ?? null;
    const allPair = Array.isArray(cachedCorners?.all) && cachedCorners.all.length >= 2
      && Number.isFinite(Number(cachedCorners.all[0])) && Number.isFinite(Number(cachedCorners.all[1]))
      ? [Number(cachedCorners.all[0]), Number(cachedCorners.all[1])] : null;
    const htPair = Array.isArray(cachedCorners?.first) && cachedCorners.first.length >= 2
      && Number.isFinite(Number(cachedCorners.first[0])) && Number.isFinite(Number(cachedCorners.first[1]))
      ? [Number(cachedCorners.first[0]), Number(cachedCorners.first[1])] : null;

    if (cm?.total != null) {
      const line = cm.defaultTotalLine;
      const ov = poissonOver(cm.total, line);
      const pickOver = ov >= 0.5;
      const prob = pickOver ? ov : 1 - ov;
      let hit = null;
      let actualLabel = q ? "Yükleniyor…" : "Detayda";
      if (allPair) {
        const tot = allPair[0] + allPair[1];
        hit = pickOver ? tot > line : tot < line;
        actualLabel = `${tot} korner (${allPair[0]}-${allPair[1]})`
          + (htPair ? ` · İY ${htPair[0] + htPair[1]} (${htPair[0]}-${htPair[1]})` : "");
      }
      const cls = hit === null ? "" : (hit ? "hit" : "miss");
      const badge = hit === null
        ? '<span class="verdict-badge" style="background:var(--surface-3);color:var(--text-muted)">Bekleniyor</span>'
        : `<span class="verdict-badge">${hit ? "✓ Tuttu" : "✗ Tutmadı"}</span>`;
      boxes.push(`<div class="verdict-box ${cls}" id="verdict-corner-box" data-corner-line="${line}" data-corner-over="${pickOver ? "1" : "0"}">
        <div class="verdict-box-head">
          <span class="verdict-box-title">Korner (Beklenen ${cm.total.toFixed(1)})</span>
          ${badge}
        </div>
        <div class="verdict-main">
          <span>${line} ${pickOver ? "ÜST" : "ALT"}</span>
          <span class="muted" style="font-size:.82rem">%${pct(prob)}</span>
        </div>
        <div class="verdict-actual">Gerçek: <b>${actualLabel}</b></div>
      </div>`);
    } else if (q) {
      const actualLabel = allPair
        ? `${allPair[0] + allPair[1]} korner (${allPair[0]}-${allPair[1]})`
          + (htPair ? ` · İY ${htPair[0] + htPair[1]} (${htPair[0]}-${htPair[1]})` : "")
        : "Yükleniyor…";
      boxes.push(`<div class="verdict-box" id="verdict-corner-box">
        <div class="verdict-box-head">
          <span class="verdict-box-title">Korner</span>
          <span class="verdict-badge" style="background:var(--surface-3);color:var(--text-muted)">Maç verisi</span>
        </div>
        <div class="verdict-main">
          <span>Toplam korner</span>
        </div>
        <div class="verdict-actual">Gerçek: <b>${actualLabel}</b></div>
      </div>`);
    }

    const syncSlot = q
      ? `<div id="match-verdict-sync" data-query="${esc(q)}" ${liveKey(res) ? `data-live-key="${esc(liveKey(res))}"` : ""} data-match="${esc(JSON.stringify({ home: { name: res.home.name }, away: { name: res.away.name } }))}" data-tab="verdict" hidden></div>`
      : "";

    return `<section class="card">
      <h2>Model ne demişti?</h2>
      <div class="verdict-grid">${boxes.join("")}</div>
      ${syncSlot}
      <p class="note">Bu olasılıklar maç oynanmadan önce hesaplandı ve
        değiştirilemez şekilde kaydedildi.
        <a href="#/model">Modelin genel isabeti</a></p>
    </section>`;
  }

  const verdict = resultVerdictsHTML(f, hg, ag, res.lambdas);

  return `
    ${backLink(data)}

    <div class="match-hero">
      <div class="hero-names">
        <div class="hero-team">
          ${crest(res.home.id, "lg")}
          <strong><span class="team-name" data-team="${esc(res.home.id)}">${esc(res.home.name)}</span></strong>
        </div>
        <div class="hero-mid">
          <strong class="hero-score final">${hg}<span class="dash">–</span>${ag}</strong>
          ${esc(dayLabel(res.kickoff))}${week}
          ${res.xg ? `<span class="muted">xG ${res.xg[0]} - ${res.xg[1]}</span>` : ""}
        </div>
        <div class="hero-team">
          ${crest(res.away.id, "lg")}
          <strong><span class="team-name" data-team="${esc(res.away.id)}">${esc(res.away.name)}</span></strong>
        </div>
      </div>
    </div>

    ${verdict ? matchTabs(`#/mac/${encodeURIComponent(res.id)}`, tab) : ""}
    ${!verdict || (tab ?? "") !== "tahmin" ? detailSlot(res, tab) : verdict}`;
}

/* Modelin cümlesi.

   Olasılıkları gizlemiyoruz — kalibrasyonları ölçüldü ve doğrular — ama
   "%36 %27 %37" tek başına hiçbir şey söylemiyor. Öte yandan düz bir
   "ev sahibi kazanır" da yanlış olurdu: ölçümde modelin güveni %50'nin
   altındayken o cümle yalnızca %43 tutuyor, yani üç maçın ikisinde yanlış.

   Çözüm, cümleyi modelin GERÇEKTEN bildiği kadarına göre kurmak. Eşikler
   uydurulmuyor: hangi güven diliminde tek seçimin ne kadar tuttuğu
   backtest'te ölçülüp meta.json'a yazılıyor, buradaki mantık o rakama
   bakıyor. Model iyileşirse cümleler kendiliğinden güçleniyor. */

/* Birlikte tutarlı senaryo.

   Marketleri ayrı ayrı en olasısına göre göstermek maçların %23'ünde kendi
   kendini çürüten bir üçlü üretiyordu — en sık "1 / 2.5 Alt / KG Var", ki
   iki takım da gol attıysa ve toplam 2'yi geçmediyse skor zorunlu olarak
   1-1, yani beraberliktir. Buradaki üçlü ortak dağılımdan seçiliyor, skoru
   da aynı maskeden geliyor; tanım gereği çelişemez.

   Ortak olasılık düşük görünecek (ortalama %24) ama dürüst olan bu: üç
   şeyin AYNI ANDA tutması, her birinin tek başına tutmasından zordur. */
function scenarioHTML(match) {
  const sc = match.scenario;
  if (!sc || !sc.score) return "";
  const who = sc.result === 0 ? esc(match.home.short || match.home.name)
    : sc.result === 2 ? esc(match.away.short || match.away.name) : "Beraberlik";
  const result = sc.result === 1 ? "Beraberlik" : `${who} kazanır`;
  return `<div class="scenario">
    <div class="sc-head">Birlikte tutarlı senaryo <b>%${pct(sc.prob)}</b></div>
    <div class="sc-row">
      <span class="sc-pill">${result}</span>
      <span class="sc-pill">2.5 ${sc.over ? "Üst" : "Alt"}</span>
      <span class="sc-pill">KG ${sc.btts ? "Var" : "Yok"}</span>
      <span class="sc-score">${sc.score[0]} - ${sc.score[1]}</span>
    </div>
    <p class="note">Üçü birden tutma olasılığı %${pct(sc.prob)}; bu senaryonun
      en olası skoru ${sc.score[0]}-${sc.score[1]} (%${pct(sc.score_prob)}).</p>
  </div>`;
}

/* Tahmin özeti: dört kutu.

   Önce her market kendi kartındaydı ve sayfa uzuyordu — "Model ne diyor?",
   "En olası skor", "2.5 Alt/Üst", "Karşılıklı Gol" alt alta dört bölüm.
   Oysa hepsi tek bir gol beklentisi modelinden çıkıyor; ayrı ayrı sunmak
   onları bağımsız iddialar gibi gösteriyordu.

   Dördü de senaryodan besleniyor, yani birbiriyle tutarlı: alt/üst ve KG
   seçimleri maçın sonucuyla BİRLİKTE en olası olan üçlüden geliyor
   (bkz. pipeline/model.py scenario). */
function predictionTiles(match, meta) {
  const p = match.markets.result;
  const sc = match.scenario;
  const topScore = match.top_scores?.[0] ?? null;
  const [lh, la] = match.lambdas ?? [];

  const tossUp = Math.abs(p[0] - p[2]) < TOSS_UP;
  const favHome = p[0] >= p[2];
  const fav = favHome ? match.home : match.away;
  const pFav = favHome ? p[0] : p[2];

  const sonuc = tossUp
    ? `<div class="pt-main">Açık maç</div>
       <div class="pt-sub">iki taraf arasında anlamlı fark yok</div>`
    : `<div class="pt-main">${esc(fav.short || fav.name)}</div>
       <div class="pt-sub">${pFav >= 0.5 ? "kazanır" : "favori"} · <b>%${pct(pFav)}</b></div>`;

  const skor = sc?.score
    ? `<div class="pt-main num">${sc.score[0]} - ${sc.score[1]}</div>
       <div class="pt-sub">%${pct(sc.score_prob)} · beklenen gol
         <b>${lh?.toFixed(2) ?? "—"}</b> – <b>${la?.toFixed(2) ?? "—"}</b></div>`
    : "";

  const tile = (title, body, extraClass = "") =>
    `<section class="ptile${extraClass ? " " + extraClass : ""}"><h3>${title}</h3>${body}</section>`;

  /* Yan marketlerde MARJİNAL kazanan gösteriliyor, senaryonunki değil.

     Senaryo üçlünün ortak olasılığını en büyütüyor ve bunu yaparken
     marjinali %50'nin altında kalan bir seçeneği seçebiliyor: maçların
     %26'sında oluyordu ve kutu "ÜST %48" gibi kendi kendini çürüten bir
     şey yazıyordu. Kutu tek bir markete cevap veriyor, o yüzden cevabı da
     o marketin kendi olasılığı olmalı. Birlikte tutarlı üçlü, aşağıdaki
     "senaryo" bloğunda ayrıca ve açıkça duruyor.

     Ayrıca bu iki market ölçümde taban oranı geçmiyor (over_2_5 %1.5,
     btts %0.3 — eşik %2). Kutu bunu söylemek zorunda, yoksa olmayan bir
     güven veriyor. */
  const side = (title, probs, labels, key) => {
    const win = probs[1] >= probs[0] ? 1 : 0;
    const info = reliability(meta.metrics, key);
    return tile(title, `
      <div class="pt-main">${labels[win]}</div>
      <div class="pt-sub"><b>%${pct(probs[win])}</b> ihtimal ·
        ${labels[1 - win].toLowerCase()} %${pct(probs[1 - win])}</div>
      ${info && !info.reliable
        ? `<div class="pt-weak" title="Geriye dönük ölçümde bu market taban orandan ayrışmadı">
             ölçümde taban orandan ayrışmıyor</div>` : ""}`);
  };

  // İlk yarı marketleri: lambdas'tan hesapla
  const ht = computeHTMarkets(match.lambdas);

  // İY 1X2 kutusu
  const htSonuc = ht ? (() => {
    const [p1, pX, p2] = ht.ht1x2;
    const bestIdx = p1 >= pX && p1 >= p2 ? 0 : pX >= p2 ? 1 : 2;
    const labels = ["Ev", "Beraberlik", "Deplasman"];
    return tile("İY Sonucu", `
      <div class="pt-main">${labels[bestIdx]}</div>
      <div class="pt-sub"><b>%${pct(ht.ht1x2[bestIdx])}</b> ihtimal</div>
      <div class="pt-mini">${["1","X","2"].map((l, i) =>
        `<span${i === bestIdx ? ' class="on"' : ""}>${l} %${pct(ht.ht1x2[i])}</span>`
      ).join("")}</div>`);
  })() : "";

  // İY 1.5 Alt/Üst kutusu
  const htAltUst = ht ? (() => {
    const over = ht.ht_over_1_5[1] >= ht.ht_over_1_5[0];
    const mainProb = over ? ht.ht_over_1_5[1] : ht.ht_over_1_5[0];
    const altProb = over ? ht.ht_over_1_5[0] : ht.ht_over_1_5[1];
    return tile("İY 1.5 Alt / Üst", `
      <div class="pt-main">${over ? "ÜST" : "ALT"}</div>
      <div class="pt-sub"><b>%${pct(mainProb)}</b> ihtimal · ${over ? "Alt" : "Üst"} %${pct(altProb)}</div>`);
  })() : "";

  // İY/MS 9-kombinasyon kutusu
  const htft = ht ? (() => {
    const best = ht.htft.indexOf(Math.max(...ht.htft));
    const cells = ht.htftLabels.map((lbl, i) =>
      `<div class="ht-ft-cell${i === best ? " best" : ""}">
        <b>${lbl}</b><span>%${pct(ht.htft[i])}</span>
      </div>`).join("");
    return tile("İlk Yarı / Maç Sonu", `<div class="ht-ft-grid">${cells}</div>`, "full-width");
  })() : "";

  return `<div class="pgrid">
    ${tile("Sonuç", sonuc + `<div class="pt-mini">${
      ["1", "X", "2"].map((l, i) =>
        `<span${i === (favHome ? 0 : 2) && !tossUp ? ' class="on"' : ""}>${l} %${pct(p[i])}</span>`
      ).join("")}</div>`)}
    ${skor ? tile("En olası skor", skor) : ""}
    ${side("2.5 Alt / Üst", match.markets.over_2_5, ["ALT", "ÜST"], "over_2_5")}
    ${side("Karşılıklı gol", match.markets.btts, ["YOK", "VAR"], "btts")}
    ${htSonuc}
    ${htAltUst}
    ${htft}
  </div>`;
}

/** Kullanıcı dostu 3 sütunlu skor olasılıkları:
    Ev Kazanır / Beraberlik / Deplasman Kazanır olarak gruplanmış en olası skorlar. */
function scoreMatrixHTML(match) {
  const [lh, la] = match.lambdas ?? [];
  if (!Number.isFinite(lh) || !Number.isFinite(la)) return "";
  const p = match.markets?.result ?? [0, 0, 0];
  const homeName = match.home.short || match.home.name;
  const awayName = match.away.short || match.away.name;
  const topMap = new Map(
    (match.top_scores ?? []).map((s) => [`${s.home}-${s.away}`, s.prob]),
  );
  const all = [];
  for (let h = 0; h <= 5; h++) {
    for (let a = 0; a <= 5; a++) {
      const exact = topMap.get(`${h}-${a}`);
      all.push({ h, a, p: exact ?? poisson(lh, h) * poisson(la, a) });
    }
  }
  const top = match.top_scores?.[0];
  const best = top
    ? { h: top.home, a: top.away, p: top.prob }
    : all.reduce((acc, c) => (c.p > acc.p ? c : acc), all[0]);
  const maxP = Math.max(...all.map((c) => c.p), 0.01);

  const groups = [
    {
      key: "home",
      title: `${homeName} kazanır`,
      prob: p[0],
      icon: crest(match.home.id),
      list: all.filter((c) => c.h > c.a).sort((x, y) => y.p - x.p).slice(0, 3),
    },
    {
      key: "draw",
      title: "Beraberlik",
      prob: p[1],
      icon: '<span class="sg-draw-dot" aria-hidden="true">X</span>',
      list: all.filter((c) => c.h === c.a).sort((x, y) => y.p - x.p).slice(0, 3),
    },
    {
      key: "away",
      title: `${awayName} kazanır`,
      prob: p[2],
      icon: crest(match.away.id),
      list: all.filter((c) => c.h < c.a).sort((x, y) => y.p - x.p).slice(0, 3),
    },
  ];

  const describeScore = (h, a, prob) => {
    const res = h > a ? `${homeName} kazanır` : h < a ? `${awayName} kazanır` : "Beraberlik";
    const ou = h + a > 2.5 ? "2.5 Üst" : "2.5 Alt";
    const btts = h > 0 && a > 0 ? "KG Var" : "KG Yok";
    return `<b>${h} - ${a}</b><span>%${(prob * 100).toFixed(1)}</span><em>${esc(res)} · ${ou} · ${btts}</em>`;
  };

  const pillars = [
    ...groups[0].list.map((c) => ({ ...c, key: "home" })),
    ...groups[1].list.map((c) => ({ ...c, key: "draw" })),
    ...groups[2].list.map((c) => ({ ...c, key: "away" })),
  ];

  return `<details class="pg-accordion sm-wrap sb-wrap">
    <summary class="pg-acc-head">
      <div class="pg-acc-left">
        <strong class="pg-acc-title">Skor olasılıkları</strong>
        <span class="pg-acc-pill">En olası: <b>${best.h} - ${best.a}</b> (%${(best.p * 100).toFixed(1)})</span>
      </div>
      <span class="pg-acc-cta"><span>İncele</span><i aria-hidden="true">▾</i></span>
    </summary>
    <div class="pg-acc-body">
      <div class="cs-block-head">
        <small>Tekil skor olasılıkları · detayı görmek için dokun</small>
        <div class="sm-head-right">
          <button type="button" class="sm-3d-toggle" data-sm-3d aria-pressed="false">3D Sütunlar</button>
        </div>
      </div>
      <div class="sg-3d-stage" hidden>
      <div class="sg-3d-floor">
        ${pillars.map((c) => {
          const isBest = c.h === best.h && c.a === best.a;
          const hPx = Math.max(24, Math.round((c.p / maxP) * 108));
          return `<button type="button" class="sg-pillar ${c.key} sm-cell${isBest ? " best on" : ""}"
            data-score-cell="${c.h}-${c.a}" data-score-prob="${c.p.toFixed(4)}"
            data-home-name="${esc(homeName)}" data-away-name="${esc(awayName)}"
            style="--ph:${hPx}px">
            <span class="sgp-pct">%${(c.p * 100).toFixed(1)}</span>
            <span class="sgp-bar"><i></i></span>
            <span class="sgp-lbl">${c.h}-${c.a}</span>
          </button>`;
        }).join("")}
      </div>
    </div>
    <div class="sg-cols">
      ${groups.map((g) => `
        <div class="sg-col ${g.key}">
          <div class="sg-col-head">
            <span class="sg-col-title">${g.icon}<span>${esc(g.title)}</span></span>
            <b>%${pct(g.prob)}</b>
          </div>
          <div class="sg-list">
            ${g.list.map((c) => {
              const isBest = c.h === best.h && c.a === best.a;
              const width = Math.max(10, Math.round((c.p / maxP) * 100));
              return `<button type="button" class="sg-item sm-cell${isBest ? " best on" : ""}"
                data-score-cell="${c.h}-${c.a}" data-score-prob="${c.p.toFixed(4)}"
                data-home-name="${esc(homeName)}" data-away-name="${esc(awayName)}">
                <span class="sg-score">${c.h} - ${c.a}</span>
                <span class="sg-bar"><i style="width:${width}%"></i></span>
                <span class="sg-pct">%${(c.p * 100).toFixed(1)}</span>
              </button>`;
            }).join("")}
          </div>
        </div>`).join("")}
    </div>
    <div class="sm-inspector" id="score-inspector">
      ${describeScore(best.h, best.a, best.p)}
    </div>
    </div>
  </details>`;
}

/** Yenilenmiş interaktif Tahmin sekmesi: özet spotlight, kategori filtreleri,
    interaktif gol/skor stüdyosu, korner stüdyosu ve piyasa/analiz. */
function predictionStudioHTML(match, meta, standing, info) {
  const p = match.markets.result;
  const sc = match.scenario;
  const topScore = match.top_scores?.[0] ?? null;
  const [lh, la] = match.lambdas ?? [];
  const totalXg = Number.isFinite(lh) && Number.isFinite(la) ? lh + la : null;
  const cm = computeCornerMarkets(match);
  const ht = computeHTMarkets(match.lambdas);

  const tossUp = Math.abs(p[0] - p[2]) < TOSS_UP;
  const favHome = p[0] >= p[2];
  const fav = favHome ? match.home : match.away;
  const pFav = favHome ? p[0] : p[2];
  const doubleChance = pFav + p[1];
  const homeName = match.home.short || match.home.name;
  const awayName = match.away.short || match.away.name;

  const over25 = match.markets.over_2_5;
  const btts = match.markets.btts;
  const overInfo = reliability(meta.metrics, "over_2_5");
  const bttsInfo = reliability(meta.metrics, "btts");

  const watermarkHTML = tossUp
    ? `<div class="ps-watermark dual" aria-hidden="true">
         ${crest(match.home.id, "ps-wm-img wm-left")}
         ${crest(match.away.id, "ps-wm-img wm-right")}
       </div>`
    : `<div class="ps-watermark single" aria-hidden="true">
         ${crest(fav.id, "ps-wm-img")}
       </div>`;

  const spotlightCrestHTML = tossUp
    ? `<div class="ps-crest-dual" aria-hidden="true">${crest(match.home.id, "ps-crest")}${crest(match.away.id, "ps-crest")}</div>`
    : crest(fav.id, "ps-crest");

  const slipBar = slipQuickHTML(match, cm);
  const inSlip = loadSlip().find((s) => s.matchId === match.id);

  const spotlight = `
    <section class="pred-spotlight">
      ${watermarkHTML}
      <div class="ps-main">
        <div class="ps-kicker">
          <span>Model öne çıkan tahmini</span>${info?.reliable
            ? `<span class="ps-skill">+%${(info.skill * 100).toFixed(1)} skill</span>` : ""}
          ${slipBar ? `<button type="button" class="ps-slip-chip${inSlip ? " on" : ""}" data-slip-drawer-toggle aria-expanded="false">
            <span aria-hidden="true">🎫</span><span>${inSlip ? "Kuponda ✓" : "Kupona ekle"}</span>
          </button>` : ""}
        </div>
        <div class="ps-hero-row">
          ${spotlightCrestHTML}
          <div class="ps-title-wrap">
            <div class="ps-headline">
              <strong>${tossUp ? "Dengeli / Açık Maç" : `${esc(fav.name)} ${pFav >= 0.5 ? "kazanır" : "favori"}`}</strong>
              <span class="ps-pct">${tossUp ? `%${pct(Math.max(...p))}` : `%${pct(pFav)}`}</span>
            </div>
            <div class="ps-tags">
              <span class="ps-tag accent">${esc(fav.short || fav.name)} kaybetmez <b>%${pct(doubleChance)}</b></span>
              <span class="ps-tag">1: %${pct(p[0])} · X: %${pct(p[1])} · 2: %${pct(p[2])}</span>
            </div>
          </div>
        </div>
      </div>
      <div class="ps-metrics">
        <div class="ps-metric">
          <span>${sc?.score ? "Senaryo skoru" : "En olası skor"}</span>
          <b>${sc?.score ? `${sc.score[0]} - ${sc.score[1]}`
            : topScore ? `${topScore.home} - ${topScore.away}` : "—"}</b>
          <small>${sc?.score ? `%${pct(sc.score_prob)} · ${sc.over ? "2.5 Üst" : "2.5 Alt"}`
            : topScore ? `%${(topScore.prob * 100).toFixed(1)} ihtimal` : ""}</small>
        </div>
        <div class="ps-metric">
          <span>Beklenen gol</span>
          <b>${totalXg != null ? totalXg.toFixed(2) : "—"}</b>
          <small>${lh != null ? `${lh.toFixed(2)} – ${la.toFixed(2)}` : ""}</small>
        </div>
        <button type="button" class="ps-metric is-link" data-jump-pred="corners" title="Korner sekmesine git">
          <span>Beklenen korner ↗</span>
          <b>${cm?.total != null ? cm.total.toFixed(1) : "—"}</b>
          <small>${cm?.home != null && cm?.away != null
            ? `${cm.home.toFixed(1)} – ${cm.away.toFixed(1)}` : "veri bekleniyor"}</small>
        </button>
      </div>
    </section>`;

  const icoGoals = `<img class="pred-ico-img" src="assets/logo.png" alt="" width="15" height="15">`;
  const icoCorner = `<svg class="pred-ico-svg" viewBox="0 0 24 24" width="15" height="15" fill="none" aria-hidden="true">
    <path d="M4 20h14" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" opacity=".55"/>
    <path d="M4 15a5 5 0 0 1 5 5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" opacity=".7"/>
    <path d="M7 20V4.5" stroke="#e2e8f0" stroke-width="1.9" stroke-linecap="round"/>
    <path d="M7.5 5l11 3.6-11 4.2V5z" fill="var(--accent)"/>
    <path d="M7.5 5l11 3.6-11 1.6V5z" fill="#6ee7b7" opacity=".7"/>
  </svg>`;
  const icoAnalysis = `<svg class="pred-ico-svg" viewBox="0 0 24 24" width="15" height="15" fill="none" aria-hidden="true">
    <path d="M4 19h16" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" opacity=".45"/>
    <path d="M5 15l4.5-4.5 3.5 3 6-7" stroke="var(--accent)" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"/>
    <path d="M15.5 6.5H19V10" stroke="var(--accent)" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"/>
    <circle cx="9.5" cy="10.5" r="1.4" fill="#6ee7b7"/>
    <circle cx="13" cy="13.5" r="1.4" fill="#6ee7b7"/>
  </svg>`;

  const nav = `
    ${slipBar ? `<div class="slip-drawer" data-slip-drawer hidden>${slipBar}</div>` : ""}
    <div class="pred-nav segmented" role="tablist" aria-label="Tahmin kategorileri">
      <button type="button" class="pred-pill on" data-pred-cat="goals" aria-pressed="true">${icoGoals}<span>Özet & Gol</span></button>
      <button type="button" class="pred-pill" data-pred-cat="corners" aria-pressed="false">${icoCorner}<span>Korner</span>${cm?.total != null ? ` <b>${cm.total.toFixed(1)}</b>` : ""}</button>
      <button type="button" class="pred-pill" data-pred-cat="analysis" aria-pressed="false">${icoAnalysis}<span>Analiz & Piyasa</span></button>
    </div>`;

  const over15 = totalXg != null ? poissonOver(totalXg, 1.5) : null;
  const over35 = totalXg != null ? poissonOver(totalXg, 3.5) : null;
  const homeScores = Number.isFinite(lh) ? 1 - poisson(lh, 0) : null;
  const awayScores = Number.isFinite(la) ? 1 - poisson(la, 0) : null;
  const htOver05 = totalXg != null ? 1 - poisson(totalXg * 0.45, 0) : null;

  const over25Win = over25[1] >= over25[0];
  const bttsWin = btts[1] >= btts[0];
  const htBestIdx = ht ? ht.ht1x2.indexOf(Math.max(...ht.ht1x2)) : 1;
  const htBestLabel = ht ? [homeName, "Beraberlik", awayName][htBestIdx] : "—";
  const htBestProb = ht ? ht.ht1x2[htBestIdx] : 0;

  const goalLines = [1.5, 2.5, 3.5, 4.5];
  const goalRows = goalLines.map((line) => {
    const ov = line === 2.5 ? over25[1] : poissonOver(totalXg, line);
    const un = line === 2.5 ? over25[0] : Math.max(0, 1 - ov);
    const overWins = ov >= un;
    const isMain = line === 2.5;
    return `
      <div class="ct-row compact${isMain ? " main" : ""}">
        <div class="ct-line"><b>${line}</b>${isMain ? '<span class="ct-tag">Ana</span>' : ""}</div>
        <div class="ct-cell${!overWins ? " win-under" : ""}"><span>Alt</span><b>%${pct(un)}</b></div>
        <div class="ct-cell${overWins ? " win-over" : ""}"><span>Üst</span><b>%${pct(ov)}</b></div>
      </div>`;
  }).join("");

  const goalsCard = `
    <div class="og-stack" data-pred-panel="goals">
      <div class="og-trio">
        <section class="og-card">
          <span class="og-kicker">2.5 Gol</span>
          <div class="og-val">
            <strong>${over25Win ? "ÜST" : "ALT"}</strong>
            <b class="${over25Win ? "over" : "under"}">%${pct(Math.max(over25[0], over25[1]))}</b>
          </div>
          <div class="og-bar"><i class="${over25Win ? "over" : "under"}" style="width:${pct(Math.max(over25[0], over25[1]))}%"></i></div>
          <div class="og-foot">${over15 != null && over35 != null
            ? `1.5 Üst <b>%${pct(over15)}</b> · 3.5 Üst <b>%${pct(over35)}</b>`
            : `Alt %${pct(over25[0])} · Üst %${pct(over25[1])}`}</div>
        </section>

        <section class="og-card">
          <span class="og-kicker">Karşılıklı Gol</span>
          <div class="og-val">
            <strong>${bttsWin ? "VAR" : "YOK"}</strong>
            <b class="${bttsWin ? "over" : "under"}">%${pct(Math.max(btts[0], btts[1]))}</b>
          </div>
          <div class="og-bar"><i class="${bttsWin ? "over" : "under"}" style="width:${pct(Math.max(btts[0], btts[1]))}%"></i></div>
          <div class="og-foot">${homeScores != null && awayScores != null
            ? `${esc(homeName)} atar <b>%${pct(homeScores)}</b> · ${esc(awayName)} <b>%${pct(awayScores)}</b>`
            : `Var %${pct(btts[1])} · Yok %${pct(btts[0])}`}</div>
        </section>

        ${ht ? `
        <section class="og-card">
          <span class="og-kicker">İlk Yarı</span>
          <div class="og-val">
            <strong>${esc(htBestLabel)}</strong>
            <b class="over">%${pct(htBestProb)}</b>
          </div>
          <div class="og-bar"><i class="over" style="width:${pct(htBestProb)}%"></i></div>
          <div class="og-foot">${htOver05 != null
            ? `İY 0.5 Üst <b>%${pct(htOver05)}</b> · İY 1.5 ${ht.ht_over_1_5[1] >= 0.5 ? "Üst" : "Alt"} <b>%${pct(Math.max(...ht.ht_over_1_5))}</b>`
            : `İY 1.5 ${ht.ht_over_1_5[1] >= 0.5 ? "Üst" : "Alt"} %${pct(Math.max(...ht.ht_over_1_5))}`}</div>
        </section>` : ""}
      </div>

      ${scoreMatrixHTML(match)}

      <details class="pg-accordion more-scores pg-details">
        <summary class="pg-acc-head">
          <div class="pg-acc-left">
            <strong class="pg-acc-title">Tüm gol barajları, İY/MS & senaryo</strong>
            <span class="pg-acc-pill">1.5 – 4.5 Gol · 9 İY/MS kombinasyonu</span>
          </div>
          <span class="pg-acc-cta"><span>İncele</span><i aria-hidden="true">▾</i></span>
        </summary>
        <div class="pg-details-body">
          <div class="cs-block" style="margin-bottom:.7rem">
            <div class="cs-block-head">
              <span>Gol Alt / Üst barajları</span>
              <small>Beklenen toplam ${totalXg != null ? totalXg.toFixed(2) : "—"} gol</small>
            </div>
            <div class="ct-table compact">${goalRows}</div>
          </div>
          ${scenarioHTML(match)}
          ${ht ? (() => {
            const best = ht.htft.indexOf(Math.max(...ht.htft));
            const maxHtft = Math.max(...ht.htft);
            const humanLabels = [
              "Ev / Ev", "Ev / Ber.", "Ev / Dep",
              "Ber. / Ev", "Ber. / Ber.", "Ber. / Dep",
              "Dep / Ev", "Dep / Ber.", "Dep / Dep",
            ];
            const cells = ht.htftLabels.map((lbl, i) => `
              <div class="ht-ft-cell${i === best ? " best" : ""}"
                   style="--heat:${(maxHtft > 0 ? ht.htft[i] / maxHtft : 0).toFixed(2)}">
                <b>${lbl}</b>
                <small class="htft-sub">${humanLabels[i]}</small>
                <span>%${pct(ht.htft[i])}</span>
              </div>`).join("");
            return `<div class="cs-block pg-htft-block">
              <div class="cs-block-head">
                <span>İlk Yarı / Maç Sonu (İY/MS)</span>
                <small>En olası: ${ht.htftLabels[best]} · ${humanLabels[best]} (%${pct(ht.htft[best])})</small>
              </div>
              <div class="ht-ft-grid">${cells}</div>
            </div>`;
          })() : ""}
        </div>
      </details>
      ${cm?.total != null ? `
      <button type="button" class="pg-jump-card" data-jump-pred="corners">
        <div class="pg-acc-left">
          <strong class="pg-acc-title pg-title-ico">${icoCorner}<span>Korner tahminleri</span></strong>
          <span class="pg-acc-pill">Beklenen: <b>${cm.total.toFixed(1)}</b>${cm.home != null && cm.away != null ? ` (${cm.home.toFixed(1)} – ${cm.away.toFixed(1)})` : ""} · Alt/Üst & Takım kornerleri</span>
        </div>
        <span class="pg-acc-cta"><span>Kornerlere git</span><i aria-hidden="true">›</i></span>
      </button>` : ""}
    </div>`;

  const marketBlock = marketHTML(match);
  const h2hBlock = h2hSlot(match);

  const compareCard = `
    <section class="card" data-pred-panel="analysis" hidden>
      <h2>Takım karşılaştırması</h2>
      <div class="compare-head">
        <span class="t">${crest(match.home.id)}<span>${esc(match.home.name)}</span></span>
        <span class="muted" style="font-size:.7rem">son 10 maç</span>
        <span class="t r"><span>${esc(match.away.name)}</span>${crest(match.away.id)}</span>
      </div>
      <div class="compare">
        ${COMPARE_ROWS.map((r) => compareRow(r.label, r.pick(match.home), r.pick(match.away))).join("")}
      </div>
      <div class="form-grid" style="margin-top:1.1rem">
        ${[match.home, match.away].map((team) => {
          const row = standing[team.id];
          return `<div class="form-col">
            <h3>${esc(team.name)}${row ? ` · ${row.rank}. sıra, ${row.points} puan` : ""}</h3>
            ${formPills(row?.form)}</div>`;
        }).join("")}
      </div>
    </section>`;

  return `
    ${spotlight}
    ${measuredNote(match, meta)}
    ${nav}
    ${goalsCard}
    ${cornerPredictionHTML(match)}
    ${marketBlock ? `<div data-pred-panel="analysis" hidden>${marketBlock}</div>` : ""}
    ${h2hBlock ? `<div data-pred-panel="analysis" hidden>${h2hBlock}</div>` : ""}
    ${compareCard}`;
}

/* Ölçülmüş isabet, tek cümle. */
function measuredNote(match, meta) {
  const p = match.markets?.result;
  const bands = meta.confidence ?? [];
  if (!p || !bands.length) return "";
  const conf = Math.max(...p);
  const band = bands.find((b) => conf >= b.lo && conf < b.hi) ?? bands.at(-1);
  const favHome = p[0] >= p[2];
  const fav = favHome ? match.home : match.away;
  const safe = (favHome ? p[0] : p[2]) + p[1];
  return `<p class="ps-measured">Geriye dönük ölçüm: bu güvendeki
    ${band.n.toLocaleString("tr-TR")} maçta tek sonuç <b>%${pct(band.single)}</b> tuttu.${
    band.single < 0.60 ? ` En güvenilir seçenek: <b>${esc(fav.short || fav.name)} kaybetmez</b> (%${pct(safe)}, ölçümde %${pct(band.double)}).` : ""}</p>`;
}

function verdictHTML(match, meta) {
  const p = match.markets?.result;
  const bands = meta.confidence ?? [];
  if (!p || !bands.length) return "";

  const conf = Math.max(...p);
  const band = bands.find((b) => conf >= b.lo && conf < b.hi) ?? bands.at(-1);

  // Beraberlik hiçbir zaman en olası sonuç olmuyor, dolayısıyla favori ya ev
  // ya deplasman.
  const favHome = p[0] >= p[2];
  const fav = favHome ? match.home : match.away;
  const pFav = favHome ? p[0] : p[2];
  const safe = pFav + p[1];

  const name = esc(fav.name);
  const single = `<b>${name} kazanır</b><span class="v-pct">%${pct(pFav)}</span>`;
  const survives = `<b>${name} kaybetmez</b><span class="v-pct">%${pct(safe)}</span>`;
  const measured = `Geriye dönük ölçümde bu güvendeki
    ${band.n.toLocaleString("tr-TR")} maçta`;

  if (band.single >= 0.60) {
    return `<section class="card verdict-card strong">
      <h2>Model ne diyor?</h2>
      <p class="v-main">${single}</p>
      <p class="v-alt">${survives}</p>
      <p class="note">${measured} bu tahmin %${pct(band.single)} tuttu;
        "kaybetmez" ifadesi %${pct(band.double)}.</p>
    </section>`;
  }
  if (band.single >= 0.50) {
    return `<section class="card verdict-card mid">
      <h2>Model ne diyor?</h2>
      <p class="v-main"><b>${name} favori</b><span class="v-pct">%${pct(pFav)}</span></p>
      <p class="v-alt">${survives}</p>
      <p class="note">${measured} tek sonuç seçmek %${pct(band.single)} tuttu —
        yani yaklaşık her iki maçtan birinde yanlış. "Kaybetmez" ifadesi
        %${pct(band.double)} tuttu.</p>
    </section>`;
  }
  return `<section class="card verdict-card open">
    <h2>Model ne diyor?</h2>
    <p class="v-main"><b>Açık maç</b></p>
    <p class="v-alt">${survives}</p>
    <p class="note">${measured} tek sonuç seçmek yalnızca %${pct(band.single)}
      tuttu. Model burada net bir şey söyleyemiyor; söyleyebildiği en
      güvenilir şey yukarıdaki ("kaybetmez" ölçümde %${pct(band.double)}).</p>
  </section>`;
}

async function viewMatch(id, tab) {
  const meta = await getJSON("meta.json");
  let match = null, data = null;
  for (const league of meta.leagues) {
    if (!league.upcoming) continue;
    const candidate = await getJSON(`${league.code}.json`);
    const found = candidate.matches.find((m) => m.id === id);
    if (found) { match = found; data = candidate; break; }
  }
  if (!match) {
    // Oynanmış maçlar tahmin listesinden düşüyor ama sonuçlarda duruyor;
    // maç akışı ve istatistikler orada da gösteriliyor.
    for (const league of meta.leagues) {
      const candidate = await getJSON(`${league.code}.json`);
      const found = (candidate.results ?? []).find((m) => m.id === id);
      if (found) {
        const result = found.league ? found : { ...found, league: candidate.league ?? league.code };
        rememberMatchClash(result.id, {
          homeId: result.home?.id,
          awayId: result.away?.id,
          homeName: result.home?.short || result.home?.name || "",
          awayName: result.away?.short || result.away?.name || "",
        });
        noteLiveDays([result]);
        return viewResult(result, candidate, meta, tab);
      }
    }
    return `<a class="back" href="#/"><span class="arrow">←</span>Maçlar</a>
      <div class="empty">Bu maç bulunamadı.</div>`;
  }

  rememberMatchClash(match.id, {
    homeId: match.home?.id,
    awayId: match.away?.id,
    homeName: match.home?.short || match.home?.name || "",
    awayName: match.away?.short || match.away?.name || "",
  });
  noteLiveDays([match]);
  const liveState = liveData.get(liveKey(match) ?? "");
  if (liveState?.finished && Number.isFinite(liveState.home) && Number.isFinite(liveState.away)) {
    const probs = match.markets?.result ?? [0.33, 0.34, 0.33];
    const pick = probs.indexOf(Math.max(...probs));
    const actual = liveState.home > liveState.away ? 0 : liveState.home === liveState.away ? 1 : 2;
    const syntheticResult = {
      ...match,
      league: match.league ?? data.league,
      score: [liveState.home, liveState.away],
      forecast: { probs, pick, hit: pick === actual },
    };
    return viewResult(syntheticResult, data, meta, tab);
  }
  setPageTitle(`${match.home.name} - ${match.away.name}`);
  const standing = Object.fromEntries(data.standings.map((r) => [r.team_id, r]));
  const [lh, la] = match.lambdas;
  const [ph, pd, pa] = match.markets.result;
  const top = match.top_scores[0];
  const rest = match.top_scores.slice(1, 5);

  const tbd = !isTimeConfirmed(match)
    ? `<p class="note">Başlama saati henüz kesinleşmedi, değişebilir.</p>` : "";

  const week = match.round ? ` · ${match.round}. Hafta` : "";
  const info = reliability(meta.metrics, "result");

  const base = `#/mac/${encodeURIComponent(id)}`;
  // Canlı liste yalnızca başlamış maçları taşıyor; orada varsa maç başlamış
  // demektir. Başlamamışta gösterilecek akış ya da istatistik yok.
  const started = !!liveData.get(liveKey(match) ?? "");

  const hero = `
    <div class="match-hero"${liveKey(match) ? ` data-live="${liveKey(match)}"` : ""}
         data-fmday="${fotmobDay(match.kickoff)}">
      <div class="hero-names">
        <div class="hero-team">
          ${crest(match.home.id, "lg")}
          <strong><span class="team-name" data-team="${esc(match.home.id)}">${esc(match.home.name)}</span><span class="cards-h"></span></strong>
          <span>Elo ${match.home.elo}</span>
          <span class="scorers goals-h"></span>
        </div>
        <div class="hero-mid">
          <!-- Canlı skor alanları applyLive() ile doluyor; maç başlamadıysa
               gizli kalıyor ve yerinde başlama saati duruyor. -->
          <strong class="hero-score">
            <span class="live-h"></span><span class="dash">–</span><span class="live-a"></span>
          </strong>
          <strong class="clock">${timeIn(match.kickoff)}</strong>
          ${esc(dayLabel(match.kickoff))}${week}
        </div>
        <div class="hero-team">
          ${crest(match.away.id, "lg")}
          <strong><span class="team-name" data-team="${esc(match.away.id)}">${esc(match.away.name)}</span><span class="cards-a"></span></strong>
          <span>Elo ${match.away.elo}</span>
          <span class="scorers goals-a"></span>
        </div>
      </div>

      <div class="prob-bar" role="img"
           aria-label="Ev %${pct(ph)}, beraberlik %${pct(pd)}, deplasman %${pct(pa)}">
        <div class="prob-seg home" style="flex:${ph}">%${pct(ph)}</div>
        <div class="prob-seg draw" style="flex:${pd}">%${pct(pd)}</div>
        <div class="prob-seg away" style="flex:${pa}">%${pct(pa)}</div>
      </div>
      <div class="prob-legend">
        <span><i style="background:var(--home)"></i>Ev sahibi kazanır</span>
        <span><i style="background:var(--draw-1x2)"></i>Beraberlik</span>
        <span><i style="background:var(--away)"></i>Deplasman kazanır</span>
      </div>
    </div>`;

  const prediction = `
    ${tbd}
    <div id="injury-notice"></div>
    ${predictionStudioHTML(match, meta, standing, info)}`;

  return `
    ${backLink(data)}
    ${hero}
    ${matchTabs(base, tab, started)}
    ${(started ? (tab ?? "") !== "tahmin" : (tab ?? "") === "kadro") ? detailSlot(match, tab) : prediction}`;
}

/** Tahmin penceresi dışındaki maç: sade fikstür satırı. Tahmin yok, çünkü
    o kadar ileri tarihte form verisi anlamsız ve saatler de kesin değil. */
function fixtureRow(match, index = 0) {
  const day = new Date(match.kickoff).toLocaleDateString("tr-TR", {
    timeZone: TZ, day: "numeric", month: "short",
  });
  return `
    <div class="match fixture" style="--i:${index}">
      <div class="match-time">
        <span class="fx-date">${esc(day)}</span>
        ${match.round ? `<span class="fx-round">${match.round}. hf</span>` : ""}
      </div>
      <div class="match-teams">
        <div class="team-line">${crest(match.home.id)}<span class="team-name" data-team="${esc(match.home.id)}">${esc(match.home.name)}</span></div>
        <div class="team-line">${crest(match.away.id)}<span class="team-name" data-team="${esc(match.away.id)}">${esc(match.away.name)}</span></div>
      </div>
      <div class="match-markets"></div>
      <div class="chev"></div>
    </div>`;
}

/** Tek takımın sayfası: yaklaşan maçları, sonuçları ve puan durumundaki yeri.
    Ek veri gerekmiyor — lig JSON'u zaten hepsini taşıyor, takıma göre
    süzüyoruz. */
/** Takımın sezonu, yarışma yarışma.

    Kupa ve lig maçları ayrı dosyalarda; takımın Avrupa maçlarını görmek için
    bütün yarışmaların taranması gerekiyor. Dosyalar `getJSON` içinde
    önbellekli, yani ilk gezinmeden sonra ek ağ trafiği yok.

    Sıra: önce takımın kendi ligi, sonra Avrupa kupaları, sonra kalanlar --
    kullanıcının aradığı şey neredeyse her zaman ilk ikisi. */
async function teamSeason(id, meta, ownLeague) {
  const involves = (m) => m.home?.id === id || m.away?.id === id;
  const order = (l) => (l.code === ownLeague ? 0 : (l.tier ?? 0) === 1 ? 1 : 2);
  const out = [];

  for (const lg of [...meta.leagues].sort((a, b) => order(a) - order(b))) {
    let data;
    try {
      data = await getJSON(`${lg.code}.json`);
    } catch { continue; }

    const played = [...freshResults(data), ...(data.results ?? [])].filter(involves);
    const upcoming = (data.matches ?? []).filter(involves);
    let rest = [];
    if (upcoming.length || played.length) {
      // Fikstür dosyası yalnızca takımın gerçekten oynadığı yarışmalar için
      // isteniyor; yirmi dosyayı boşuna indirmemek için.
      try {
        const all = await getJSON(`${lg.code}-fixtures.json`);
        const shown = new Set(upcoming.map((m) => m.id));
        rest = (all.fixtures ?? []).filter((m) => involves(m) && !shown.has(m.id));
      } catch { /* fikstür dosyası olmayabilir */ }
    }
    if (played.length || upcoming.length || rest.length) {
      out.push({ code: lg.code, name: lg.name, played, upcoming, rest });
    }
  }
  return out;
}

/** Yarışma başlığı + oynanmışlar + sezonun kalanı. */
function competitionBlock(comp, id) {
  const total = comp.played.length + comp.upcoming.length + comp.rest.length;
  const head = `<a class="league-head" href="#/lig/${encodeURIComponent(comp.code)}">
    ${leagueLogo(comp.code)}<span class="lh-name">${esc(comp.name)}</span>
    <span class="lh-count">${total} maç</span>
    <span class="chev" aria-hidden="true">›</span></a>`;

  const playedRows = comp.played.length ? `
    <div class="date-head">Oynanmış maçlar · ${comp.played.length}</div>
    <div class="match-list">${comp.played
      .map((m, i) => resultRow(m, i, id)).join("")}</div>` : "";

  // Tahminli maçlar önce, sonra pencerenin ötesindeki sade fikstür.
  const ahead = [...comp.upcoming.map((m, i) => matchRow(m, i)),
                 ...comp.rest.map((m, i) => fixtureRow(m, i))];
  const aheadRows = ahead.length ? `
    <div class="date-head">Sezonun kalanı · ${ahead.length}</div>
    <div class="match-list">${ahead.join("")}</div>` : "";

  return head + playedRows + aheadRows;
}

async function viewTeam(id, tab) {
  const teams = await loadTeams();
  const team = teams.find((t) => t.id === id);
  if (!team) {
    setPageTitle("Takım bulunamadı");
    return `<a class="back" href="#/"><span class="arrow">←</span>Maçlar</a>
      <div class="empty">Takım bulunamadı.</div>`;
  }
  setPageTitle(team.name);

  const data = await getJSON(`${team.league}.json`);
  noteLiveDays(data.matches);
  const meta = await getJSON("meta.json");
  const leagueName = meta.leagues.find((l) => l.code === team.league)?.name ?? team.league;
  const involves = (m) => m.home.id === id || m.away.id === id;

  const upcoming = data.matches.filter(involves);

  // Tam sezon fikstürü ayrı dosyada; yalnızca burada isteniyor. Tahmin
  // penceresindeki maçlar zaten `upcoming` içinde tahminleriyle var, onları
  // tekrar göstermiyoruz.
  let fixtures = [];
  try {
    const all = await getJSON(`${team.league}-fixtures.json`);
    const shown = new Set(upcoming.map((m) => m.id));
    fixtures = (all.fixtures ?? []).filter((m) => involves(m) && !shown.has(m.id));
  } catch { /* fikstür dosyası yoksa sadece tahminli maçlar gösterilir */ }
  const played = [...freshResults(data), ...data.results].filter(involves);
  const row = data.standings.find((r) => r.team_id === id);
  const fav = favourites().has(id);

  const rank = row
    ? `${row.rank}. sıra · ${row.points} puan · ${row.played} maç`
    : "bu sezon henüz maç oynamadı";

  const upcomingHTML = upcoming.length
    ? groupByDay(upcoming).map(([, day]) => `
        <div class="date-head">${esc(dayLabel(day[0].kickoff))}</div>
        <div class="match-list">${day.map(matchRow).join("")}</div>`).join("")
    : `<div class="empty">Tahmin penceresinde maçı yok.</div>`;

  const base = `#/takim/${encodeURIComponent(id)}`;
  const tabs = [["", "Maçlar"], ["fikstur", "Fikstür"], ["puan", "Puan Durumu"]]
    .map(([slug, label]) => {
      const href = slug ? `${base}/${slug}` : base;
      const current = (tab ?? "") === slug ? ' aria-current="page"' : "";
      return `<a class="tab" href="${href}"${current}>${label}</a>`;
    }).join("");

  // Sonuçlar gün gün: sezon ilerledikçe yalnızca saat göstermek hangi maçın
  // ne zaman oynandığını belirsiz bırakıyor.
  // Fikstür sekmesi takımın BÜTÜN yarışmalarını gösteriyor: lig, Avrupa
  // kupası, hepsi ayrı başlık altında ve her birinde önce oynanmışlar sonra
  // sezonun kalanı. Eskiden yalnızca kendi liginin kalan maçları vardı.
  const season = await teamSeason(id, meta, team.league);
  const fixtureHTML = season.length
    ? season.map((c) => competitionBlock(c, id)).join("")
    : `<div class="empty">Bu sezon için maç bulunamadı.</div>`;

  // Puan tablosu takım sayfasında da var: takımın ligde nerede olduğunu
  // görmek için başka sayfaya gitmek gerekmesin. Takımın satırı vurgulu.
  const tableHTML = standingsHTML(data, id);

  const playedHTML = played.length
    ? groupByDay(played).reverse().map(([, day]) => `
        <div class="date-head">${esc(dayLabel(day[0].kickoff))}</div>
        <div class="match-list">${day.map((m, i) => resultRow(m, i, id)).join("")}</div>`).join("")
    : "";

  return `
    <a class="back" href="${lastList.href}"><span class="arrow">←</span>${esc(lastList.label)}</a>

    <div class="team-hero">
      ${crest(id, "lg")}
      <div class="team-hero-text">
        <h1>${esc(team.name)}</h1>
        <p class="sub">
          <a href="#/lig/${encodeURIComponent(team.league)}">${esc(leagueName)}</a> · ${esc(rank)}
        </p>
        ${row ? `<div class="pills">${row.form.map((f) =>
          `<span class="pill ${f}">${f}</span>`).join("")}</div>` : ""}
      </div>
      <button class="star team-star" type="button" data-fav="${esc(id)}"
              aria-pressed="${fav}"
              aria-label="${fav ? "Favorilerden çıkar" : "Favorilere ekle"}">★</button>
    </div>

    <nav class="tabs team-tabs">${tabs}</nav>
    ${tab === "puan" ? tableHTML
      : tab === "fikstur"
        ? fixtureHTML
        : `${upcomingHTML}${playedHTML}`}`;
}

async function liveRecordHTML() {
  let data;
  try { data = await getJSON("accuracy.json"); } catch { return ""; }
  const vs = data.vs_market;
  const vsHTML = vs ? `<section class="card">
    <h2>Model ve bahis piyasası
      <span class="badge${vs.model_better ? "" : " weak"}">
        ${vs.model_better ? "model önde" : "piyasa önde"}</span></h2>
    <div class="bars">
      <div class="bar-row"><span>Model</span>
        <div class="bar-track"><div class="bar-fill ${vs.model_better ? "yes" : ""}"
          style="width:${Math.min(100, (1 - vs.model_logloss / 1.2) * 100).toFixed(1)}%"></div></div>
        <span class="bar-pct">${vs.model_logloss.toFixed(4)}</span></div>
      <div class="bar-row"><span>Piyasa</span>
        <div class="bar-track"><div class="bar-fill ${vs.model_better ? "" : "yes"}"
          style="width:${Math.min(100, (1 - vs.market_logloss / 1.2) * 100).toFixed(1)}%"></div></div>
        <span class="bar-pct">${vs.market_logloss.toFixed(4)}</span></div>
    </div>
    <p class="note">Aynı ${vs.n} maçta, aynı ölçüyle (logloss — düşük olan iyi).
      Baseline'ı geçmek kolaydır; asıl zor olan bahis piyasasını geçmektir, çünkü
      oranlar sakatlık ve kadro bilgisini de içerir. ${vs.since} tarihinden beri
      biriken bu kıyas, tahminler maçtan önce kaydedildiği için geriye dönük
      değiştirilemez.</p>
  </section>` : "";

  const markets = Object.values(data.markets ?? {});
  if (!markets.length) {
    return vsHTML + `<section class="card">
      <h2>Yayındaki isabet</h2>
      <p class="muted" style="margin:0">Henüz sonuçlanmış tahmin yok. Site
        yayınlandıktan sonra her tahmin kaydediliyor ve maç bitince sonucuyla
        eşleştiriliyor; bu tablo maçlar oynandıkça kendiliğinden dolacak.</p>
    </section>`;
  }
  const rows = markets.map((m) => `
    <tr><td>${esc(m.label)}</td><td>${m.n}</td>
      <td>%${(m.accuracy * 100).toFixed(1)}</td>
      <td>%${(m.baseline_accuracy * 100).toFixed(1)}</td>
      <td>${m.logloss.toFixed(4)}</td><td>${esc(m.since)}</td></tr>`).join("");
  return vsHTML + `<section class="card">
    <h2>Yayındaki isabet <span class="badge">${data.total} tahmin doğrulandı</span></h2>
    <div class="table-scroll"><table class="table-metrics">
      <thead><tr><th>Market</th><th>Tahmin</th><th>İsabet</th>
        <th>Baseline</th><th>Logloss</th><th>Başlangıç</th></tr></thead>
      <tbody>${rows}</tbody></table></div>
    <p class="muted" style="margin:.75rem 0 0;font-size:.8rem">
      Bu tahminler maç oynanmadan önce kaydedildi ve sonradan değiştirilmedi.</p>
  </section>`;
}

/** Cümlenin ne kadar tuttuğu. Site "Barcelona kazanır" ya da "açık maç"
    derken bu ölçüme dayanıyor; rakamı göstermek iddiayı denetlenebilir
    kılıyor. */
function confidenceHTML(meta) {
  const bands = meta.confidence ?? [];
  if (!bands.length) return "";
  const rows = bands.map((b) => `
    <tr><td>%${pct(b.lo)}–${b.hi >= 1 ? "100" : pct(b.hi)}</td>
      <td>${b.n.toLocaleString("tr-TR")}</td>
      <td>%${pct(b.single)}</td>
      <td>%${pct(b.double)}</td></tr>`).join("");
  return `<section class="card">
    <h2>Modelin cümlesi ne kadar tutuyor?</h2>
    <div class="table-scroll"><table class="table-metrics">
      <thead><tr><th>Modelin güveni</th><th>Maç</th>
        <th>"Kazanır" tuttu</th><th>"Kaybetmez" tuttu</th></tr></thead>
      <tbody>${rows}</tbody></table></div>
    <p class="note">Maç sayfasında model, güvenine göre farklı bir cümle
      kuruyor. Güveni düşükken tek bir sonuç seçmek yaklaşık her iki maçtan
      birinde yanlış çıkıyor; o yüzden orada "açık maç" deyip
      söyleyebildiği en güvenilir şeyi ("favori kaybetmez") öne çıkarıyor.
      Eşikler bu tablodan geliyor, elle seçilmedi.</p>
  </section>`;
}

/** Kaybın nerede olduğu. Ortalama isabet tek başına yanıltıcı: maçların
    yarısında model çok iyi, diğer yarısında neredeyse hiçbir şey bilmiyor. */
function eloGapHTML(meta) {
  const bands = meta.elo_gaps ?? [];
  if (!bands.length) return "";
  const label = (b) => b.hi === null ? `${b.lo}+` : `${b.lo}–${b.hi}`;
  const rows = bands.map((b) => `
    <tr><td>${label(b)}</td>
      <td>${b.n.toLocaleString("tr-TR")}</td>
      <td>${(b.skill * 100).toFixed(1)}%</td>
      <td>%${pct(b.accuracy)}</td></tr>`).join("");
  return `<section class="card">
    <h2>Model nerede iyi, nerede değil?</h2>
    <div class="table-scroll"><table class="table-metrics">
      <thead><tr><th>Takımlar arası Elo farkı</th><th>Maç</th>
        <th>Kazanç</th><th>İsabet</th></tr></thead>
      <tbody>${rows}</tbody></table></div>
    <p class="note">Güçler arasında belirgin fark varsa model çok iyi; denk
      takımlarda taban orandan neredeyse ayrışamıyor. Bu bir hata değil
      sınır: denk maçlarda beraberliğin eksik tahmin edildiğini bulup
      düzelttik, tahmin yalnızca %0.02 iyileşti — yani o maçlar model
      yanıldığı için değil, gerçekten belirsiz oldukları için zor.
      Kazanç her dilimde o dilimin <em>kendi</em> taban oranına göre
      hesaplandı.</p>
  </section>`;
}

async function viewModel() {
  setPageTitle("Model İsabeti");
  const meta = await getJSON("meta.json");
  const live = await liveRecordHTML();
  const rows = Object.values(meta.metrics ?? {}).map((m) => `
    <tr><td>${esc(m.label)}</td><td>${m.n}</td>
      <td>${m.logloss.toFixed(4)}</td><td>${m.baseline_logloss.toFixed(4)}</td>
      <td>${(m.skill * 100).toFixed(1)}%</td>
      <td>%${(m.accuracy * 100).toFixed(1)}</td>
      <td>%${(m.baseline_accuracy * 100).toFixed(1)}</td>
      <td>${m.reliable ? '<span class="badge">güvenilir</span>'
                       : '<span class="badge weak">edge yok</span>'}</td></tr>`).join("");

  return `
    <a class="back" href="#/"><span class="arrow">←</span>Maçlar</a>
    <div class="page-head">
      <div class="page-title"><h1>Model ne kadar iyi?</h1></div>
      <p class="sub">Walk-forward ölçüm: her sezon, yalnızca kendisinden önce
        oynanmış maçlarla eğitilen modelle tahmin edildi.</p>
    </div>
    ${live}
    <section class="card">
      <div class="table-scroll"><table class="table-metrics">
        <thead><tr><th>Market</th><th>Maç</th><th>Logloss</th><th>Baseline</th>
          <th>Kazanç</th><th>İsabet</th><th>Baseline isabet</th><th></th></tr></thead>
        <tbody>${rows}</tbody></table></div>
      <p class="note">Logloss düşük olması iyidir ve olasılıkların ne kadar doğru
        olduğunu ölçer. Çıplak isabet oranı yanıltıcıdır: "her maça üst de" demek
        %53 isabet verir, bu bir başarı değildir. Bu yüzden bir market ancak
        logloss'u baseline'dan belirgin şekilde iyiyse güvenilir sayılıyor.</p>
    </section>
    ${confidenceHTML(meta)}
    ${eloGapHTML(meta)}
    <section class="card">
      <h2>Nasıl çalışıyor</h2>
      <p style="margin:0 0 .6rem">Model tek bir şey tahmin ediyor: her takımın o
        maçta atması beklenen gol sayısı. Bu iki sayıdan bir skor olasılık matrisi
        kuruluyor ve bütün marketler aynı matristen okunuyor — bu yüzden tahminler
        birbiriyle çelişemiyor.</p>
      <p style="margin:0 0 .6rem">Girdiler: Elo gücü, son 5 ve 10 maçın gol ve xG
        ortalamaları, ev/deplasman formu ve dinlenme süresi. Her maçın girdileri
        yalnızca o maç başlamadan önce biten maçlardan hesaplanıyor; bu bir testle
        zorunlu kılınıyor.</p>
      <p style="margin:0"><strong>Neden neredeyse hiç "beraberlik" yazmıyor?</strong>
        Çünkü beraberlik futbolda tek başına nadiren en olası sonuçtur: olasılığı
        pratikte %33'ü aşmazken favorininki rahatça aşar. Ölçümde 4152 maçın
        yalnızca birinde beraberlik en yüksek olasılık çıktı — ama beraberlik
        olasılıkları doğru: model ortalama %24.6 dedi, gerçekte %25.4 oldu.
        Yani model beraberliği eksik tahmin etmiyor, beraberlik sadece nadiren
        <em>kazanan</em> seçenek oluyor. Bahis oranları da aynı sebeple böyledir.</p>
    </section>`;
}

// ─── Durum ve yönlendirme ──────────────────────────────────────────────────

const state = {
  day: null, stripStart: null, week: null,
  calOpen: false, calMonth: null, calCtx: null, filterOpen: false,
  couponOpen: false, couponDay: null,
  dayTab: "all",
};

let lastHash = null;
let routeVersion = 0;

/* Tarayıcının kendi kaydırma geri yüklemesi kapatılıyor. Açık kaldığında
   bizim scrollTo(0,0) çağrımızdan SONRA çalışıp onu eziyor ve sayfa aşağı
   kaydırılmış açılıyordu. İçerik zaten fetch sonrası çizildiği için tarayıcı
   konumu yanlış anda geri yüklüyor.
   Konumu kendimiz saklıyoruz: yeni bir görünüm en üstten başlıyor, geri
   dönüldüğünde kaldığın yere dönüyorsun. */
if ("scrollRestoration" in history) history.scrollRestoration = "manual";
/* Ana sayfada adres "#/" yerine sade kalsın; paylaşılan bağlantı daha
   temiz görünüyor. İç sayfalar hash ile devam ediyor: yol tabanlı
   yönlendirme GitHub Pages'te 404 durum kodu gerektiriyor ve o taviz bu
   kazanca değmez.

   `replaceState` hashchange tetiklemiyor, dolayısıyla yönlendirmeye
   dokunmuyor; yalnızca adres çubuğunu temizliyor. Kaydırma hafızası
   ana sayfayı iki anahtarla da tanıyor ("#/" ve ""). */
function tidyHomeUrl() {
  if (!location.hash || (location.hash !== "#/" && location.hash !== "#")) return;
  history.replaceState(null, "", location.pathname + location.search);
  lastHash = "";
}

const scrollMemory = new Map();

/** Kullanıcının ana sayfada görmek istediği ligler. Boş küme "hepsi"
    demek — filtre kurulmamışken hiçbir şey gizlenmemeli. localStorage'da
    saklanıyor ki ziyaretler arasında kalsın. */
function hiddenLeagues() {
  try {
    return new Set(JSON.parse(localStorage.getItem("ballinc-hidden") || "[]"));
  } catch { return new Set(); }
}

function setHiddenLeagues(set) {
  try { localStorage.setItem("ballinc-hidden", JSON.stringify([...set])); }
  catch { /* özel pencere */ }
}

/** Seçili liglerden modelin en olası 1X2 sonuçlarını ve Türkiye yasal İddaa
    oranlarını kullanarak üç kupon oluşturur. İddaa bülteninde olmayan maçlar
    kupona alınmaz. */
let couponCandidates = [];
let iddaaCache = null;

const IDDAA_STOPWORDS = new Set([
  "fc", "fk", "sk", "sc", "cf", "ac", "as", "ssc", "us", "bk", "ik",
  "if", "sv", "vfb", "tsg", "rc", "cd", "ud", "sd", "rcd", "afc", "jk", "spor",
]);

function normalizeIddaaTeam(value) {
  return String(value ?? "")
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
    .replace(/munich/g, "munih")
    .replace(/munchen/g, "munih")
    .replace(/[^a-z0-9 ]+/g, " ")
    .split(/\s+/)
    .filter((token) => token && !IDDAA_STOPWORDS.has(token))
    .join("");
}

function iddaaTeamMatches(team, iddaaNorm) {
  if (!iddaaNorm) return false;
  const names = [team?.name, team?.short].map(normalizeIddaaTeam).filter(Boolean);
  return names.some((n) => n === iddaaNorm || n.includes(iddaaNorm) || iddaaNorm.includes(n));
}

async function fetchIddaaOdds() {
  if (iddaaCache && Date.now() - iddaaCache.at < 300_000) return iddaaCache.events;
  if (!goalProxy) throw new Error("İddaa oran servisi ayarlı değil");
  const response = await fetchProxy("iddaa=1");
  if (!response.ok) throw new Error(`İddaa bülteni alınamadı (HTTP ${response.status})`);
  const payload = await response.json();
  const events = (payload.events ?? []).map((ev) => ({
    hn: normalizeIddaaTeam(ev.h),
    an: normalizeIddaaTeam(ev.a),
    d: Number.isFinite(ev.d) ? ev.d * 1000 : null,
    o: ev.o,
    ou25: ev.ou25 ?? null,
    btts: ev.btts ?? null,
  }));
  iddaaCache = { at: Date.now(), events };
  return events;
}

function findIddaaEvent(match, iddaaEvents) {
  const kickoffMs = Date.parse(match.kickoff);
  for (const ev of iddaaEvents ?? []) {
    if (ev.d !== null && Number.isFinite(kickoffMs)
        && Math.abs(ev.d - kickoffMs) > 6 * 3600_000) continue;
    if (iddaaTeamMatches(match.home, ev.hn) && iddaaTeamMatches(match.away, ev.an)) {
      return ev;
    }
  }
  return null;
}

function findIddaaOdds(match, iddaaEvents) {
  return findIddaaEvent(match, iddaaEvents)?.o ?? null;
}

function iddaaOddForMarket(ev, marketKey) {
  if (!ev) return null;
  if (marketKey === "1") return ev.o?.[0] ?? null;
  if (marketKey === "X") return ev.o?.[1] ?? null;
  if (marketKey === "2") return ev.o?.[2] ?? null;
  if (marketKey === "U25") return ev.ou25?.[0] ?? null;
  if (marketKey === "O25") return ev.ou25?.[1] ?? null;
  if (marketKey === "BTTS1") return ev.btts?.[0] ?? null;
  if (marketKey === "BTTS0") return ev.btts?.[1] ?? null;
  return null;
}

function couponDayLabel(key) {
  if (key === todayKey()) return "Bugün";
  const tomorrow = shiftKey(todayKey(), 1);
  if (key === tomorrow) return "Yarın";
  return keyDate(key).toLocaleDateString("tr-TR", {
    weekday: "short",
    day: "numeric",
    month: "short",
  });
}

let lastAutoCoupons = {};

function renderCouponBody() {
  const host = el("filter-host");
  const body = host.querySelector(".coupon-body");
  if (!body) return;
  const selected = state.couponDay ?? todayKey();
  const stake = state.couponStake ?? 100;
  const dayCandidates = couponCandidates.filter((candidate) =>
    dayKey(candidate.match.kickoff) === selected);
  const stakes = [50, 100, 250, 500];
  body.innerHTML = `
    <div class="coupon-toolbar">
      <div class="coupon-days" aria-label="Kupon tarihi">
        ${[0, 1, 2, 3, 4, 5, 6].map((offset) => {
          const key = shiftKey(todayKey(), offset);
          const count = couponCandidates.filter((candidate) =>
            dayKey(candidate.match.kickoff) === key).length;
          return `<button class="coupon-day${key === selected ? " on" : ""}${count === 0 ? " is-empty" : ""}"
            type="button" data-coupon-day="${key}" aria-pressed="${key === selected}">
            <span>${esc(couponDayLabel(key))}</span><b>${count}</b>
          </button>`;
        }).join("")}
      </div>
      <div class="coupon-stakes" aria-label="Tutar">
        <span class="cs-lbl">Tutar</span>
        ${stakes.map((amt) => `
          <button type="button" class="cs-chip${amt === stake ? " on" : ""}"
            data-coupon-stake="${amt}" aria-pressed="${amt === stake}">${amt} ₺</button>`).join("")}
      </div>
    </div>
    ${couponPanelHTML(dayCandidates, stake)}`;
}

async function openCouponModal() {
  const host = el("filter-host");
  const today = todayKey();
  const maxCouponDay = shiftKey(today, 6);
  if (!state.couponDay || state.couponDay < today || state.couponDay > maxCouponDay) {
    state.couponDay = today;
  }
  host.innerHTML = `
    <div class="coupon-scrim" data-coupon-close aria-hidden="true"></div>
    <div class="coupon-panel" role="dialog" aria-label="Otomatik kupon stüdyosu">
      <div class="coupon-head">
        <div>
          <h2>🎫 Otomatik Kupon Stüdyosu</h2>
          <span id="coupon-selected-leagues">Resmi İddaa oranları taranıyor…</span>
        </div>
        <button class="icon-btn" type="button" data-coupon-close aria-label="Kapat">✕</button>
      </div>
      <div class="coupon-body"><div class="empty">Kuponlar hazırlanıyor…</div></div>
    </div>`;
  state.couponOpen = true;

  try {
    const meta = await getJSON("meta.json");
    const hidden = hiddenLeagues();
    const codes = meta.leagues
      .filter((l) => l.upcoming > 0 && !hidden.has(l.code))
      .map((l) => l.code);
    const names = meta.leagues
      .filter((l) => l.upcoming > 0 && !hidden.has(l.code))
      .map((l) => l.name);
    const leagueLabel = host.querySelector("#coupon-selected-leagues");
    if (leagueLabel) {
      leagueLabel.textContent = names.length
        ? `Resmi İddaa oranları · ${names.length} aktif lig · modelin en güçlü 1X2 seçimleri`
        : "Seçili lig yok";
    }
    const [loaded, iddaaEvents] = await Promise.all([
      Promise.all(codes.map(async (code) => ({
        code,
        data: await getJSON(`${code}.json`),
      }))),
      fetchIddaaOdds(),
    ]);
    couponCandidates = [];
    const now = Date.now();
    for (const { code, data } of loaded) {
      for (const match of data.matches ?? []) {
        if (match.score || !match.markets?.result) continue;
        const live = liveData.get(liveKey(match) ?? "");
        const kickoffMs = Date.parse(match.kickoff);
        if (live?.ongoing || live?.finished
            || (Number.isFinite(kickoffMs) && kickoffMs <= now)) continue;
        const iddaaOdds = findIddaaOdds(match, iddaaEvents);
        if (!iddaaOdds) continue;
        const probs = match.markets.result;
        const pick = probs.indexOf(Math.max(...probs));
        const odds = Number(iddaaOdds[pick]);
        if (!Number.isFinite(odds) || odds < 1.01) continue;
        couponCandidates.push({
          odds,
          probability: probs[pick],
          league: code,
          leagueName: data.name,
          match,
          outcome: ["1", "X", "2"][pick],
        });
      }
    }
    renderCouponBody();
  } catch (error) {
    host.querySelector(".coupon-body").innerHTML =
      `<div class="empty">İddaa oranları yüklenemedi: ${esc(error.message)}</div>`;
  }
}

function beamCoupon(candidates, target, maxOdds) {
  if (!candidates.length) return null;
  const pool = candidates
    .slice()
    .sort((a, b) => b.probability - a.probability || b.odds - a.odds)
    .slice(0, 42);
  let states = [{ odds: 1, picks: [] }];

  for (const candidate of pool) {
    const next = states.slice();
    for (const state of states) {
      if (state.picks.length >= 12) continue;
      const odds = state.odds * candidate.odds;
      if (odds >= maxOdds) continue;
      next.push({ odds, picks: [...state.picks, candidate] });
    }

    const unique = new Map();
    for (const state of next) {
      const bucket = `${state.picks.length}:${Math.round(state.odds * 20)}`;
      const previous = unique.get(bucket);
      if (!previous || state.picks.length > previous.picks.length) unique.set(bucket, state);
    }
    states = [...unique.values()]
      .sort((a, b) => Math.abs(Math.log(a.odds) - Math.log(target))
        - Math.abs(Math.log(b.odds) - Math.log(target)))
      .slice(0, 700);
  }

  const valid = states.filter((s) => s.picks.length >= 2
    && s.odds >= targetRange(target).min
    && s.odds < targetRange(target).max);
  if (!valid.length) {
    return null;
  }
  return valid.sort((a, b) => Math.abs(a.odds - target) - Math.abs(b.odds - target))[0];
}

function targetRange(target) {
  if (target === 8) return { min: 1.01, max: 10 };
  if (target === 30) return { min: 10, max: 50 };
  return { min: 50, max: 1000 };
}

function couponPanelHTML(candidates, stake = 100) {
  lastAutoCoupons = {};
  if (!candidates.length) {
    return `<div class="empty">Seçili liglerde bu gün için İddaa bülteninde oranlı maç bulunmuyor.</div>
      <p class="coupon-disclaimer">Oranlar Türkiye yasal İddaa bülteninden alınır; maç başlangıcına göre değişebilir.</p>`;
  }
  const specs = [
    { target: 8, title: "Düşük Risk", badge: "10 Altı", cls: "low" },
    { target: 30, title: "Orta Risk", badge: "10–50 Arası", cls: "mid" },
    { target: 70, title: "Yüksek Oran", badge: "50+ Sürpriz", cls: "high" },
  ];
  const cards = specs.map((spec) => {
    const range = targetRange(spec.target);
    const coupon = beamCoupon(candidates, spec.target, range.max);
    if (!coupon) {
      return `<section class="coupon-card ${spec.cls}">
        <div class="coupon-card-head">
          <div><span class="cc-badge">${esc(spec.badge)}</span><h2>${esc(spec.title)}</h2></div>
        </div>
        <div class="empty">Bu aralık için yeterli maç bulunamadı.</div>
      </section>`;
    }
    lastAutoCoupons[spec.cls] = coupon;
    const combProb = coupon.picks.reduce((acc, p) => acc * (p.probability || 0.25), 1);
    const payout = Math.round(coupon.odds * stake);
    const rows = coupon.picks.map((pick) => {
      const m = pick.match;
      const hn = m.home.short || m.home.name;
      const an = m.away.short || m.away.name;
      return `
      <a class="coupon-match" href="#/mac/${encodeURIComponent(m.id)}" data-coupon-close>
        <div class="cm-left">
          <div class="cm-crests">${crest(m.home.id)}${crest(m.away.id)}</div>
          <div class="cm-meta">
            <b>${esc(hn)} – ${esc(an)}</b>
            <small>${esc(pick.leagueName)} · ${timeIn(m.kickoff)}</small>
          </div>
        </div>
        <div class="coupon-pick">
          <span class="cp-chip"><i>MS ${esc(pick.outcome)}</i><b>${pick.odds.toFixed(2)}</b></span>
          <small>Model %${pct(pick.probability)}</small>
        </div>
      </a>`;
    }).join("");
    return `<section class="coupon-card ${spec.cls}" data-coupon-card="${spec.cls}">
      <div class="coupon-card-head">
        <div>
          <span class="cc-badge">${esc(spec.badge)} · ${coupon.picks.length} maç</span>
          <h2>${esc(spec.title)}</h2>
        </div>
        <div class="cc-total-box">
          <b class="coupon-total">${coupon.odds.toFixed(2)}x</b>
          <small>${stake} ₺ → ${payout.toLocaleString("tr-TR")} ₺</small>
        </div>
      </div>
      <div class="cc-prob-bar">
        <span>Birleşik model olasılığı</span>
        <b>%${(combProb * 100).toFixed(1)}</b>
      </div>
      <div class="cc-rows">${rows}</div>
      <div class="cc-actions">
        <button class="cc-btn primary" type="button" data-import-coupon="${spec.cls}">+ Sepete aktar</button>
        <button class="cc-btn ghost" type="button" data-copy-coupon="${spec.cls}">Kopyala</button>
      </div>
    </section>`;
  });
  return `<div class="coupon-cards">${cards.join("")}</div>
    <p class="coupon-disclaimer">Oranlar Türkiye yasal İddaa bülteninden alınır. Tahminler bilgilendirme
      amaçlıdır, kupon sonucu garanti edilmez. Seçimler modelin en olası 1X2 sonucu ve güncel İddaa oranıyla oluşturulur.</p>`;
}

/** Filtreyi gövde seviyesindeki kabına çizer.

    `#view` içinde olamaz: sayfa geçiş animasyonu her doğrudan çocuğa kalıcı
    bir yığınlama bağlamı veriyor ve panelin z-index'i o bağlamın dışına
    çıkamıyor — maç listesi panelin üstüne biniyordu. */
function paintFilter(leagues) {
  const host = el("filter-host");
  // Her seçimde panel yeniden çiziliyor; kaydırma konumu korunmazsa
  // listenin altındaki bir ligi seçince ekran başa fırlıyordu.
  const at = host.querySelector(".filter-body")?.scrollTop ?? 0;
  host.innerHTML = state.filterOpen ? filterPanelHTML(leagues) : "";
  const body = host.querySelector(".filter-body");
  if (body && at) body.scrollTop = at;
}

function filterPanelHTML(leagues) {
  const hidden = hiddenLeagues();
  // Yirmi yarışma dikey liste olarak uzun ve okunması yorucu; logoların
  // olduğu bir ızgarada hepsi tek ekranda görünüyor ve seçim tek dokunuş.
  const cell = (l) => `
    <button class="filter-cell" type="button" data-toggle-league="${esc(l.code)}"
            aria-pressed="${!hidden.has(l.code)}" title="${esc(l.name)}">
      ${leagueLogo(l.code)}
      <span class="fc-name">${esc(l.name)}</span>
      <span class="fc-count">${l.upcoming ? `${l.upcoming} maç` : "yakında"}</span>
    </button>`;
  const group = (tier, title) => {
    const found = leagues.filter((l) => (l.tier ?? 0) === tier);
    if (!found.length) return "";
    return `<div class="filter-group">${esc(title)}</div>
      <div class="filter-grid">${found.map(cell).join("")}</div>`;
  };
  const rows = group(0, "Ligler") + group(1, "Avrupa kupaları")
    + group(4, "Alt ligler") + group(2, "Diğer ligler") + group(3, "Milli Takımlar");
  // Bulanık katman panelle AYNI yığınlama bağlamında olmalı; kök seviyeye
  // koyulursa .page-head'in kendi bağlamı yüzünden panelin altında kalıyor
  // ve panelin kendisi de bulanıklaşıyor (takvimde aynı hatayı yapmıştım).
  return `<div class="filter-scrim" aria-hidden="true"></div>
    <div class="filter-panel" role="dialog" aria-label="Lig filtresi">
      <div class="filter-head">
        <span>Ligler <b>${leagues.length - hidden.size}/${leagues.length}</b></span>
        <button class="icon-btn" type="button" data-filter="close" aria-label="Kapat">✕</button>
      </div>
      <div class="filter-body">${rows}</div>
      <div class="filter-foot">
        <button class="cal-today-btn" type="button" data-league-main>Sadece ana ligler</button>
        <button class="cal-today-btn" type="button" data-league-all>Hepsini göster</button>
      </div>
    </div>`;
}

/** Maç sayfasından "geri" hangi listeye dönmeli. Kullanıcı tüm maçlardan
    geldiyse tüm maçlara, bir lig sayfasından geldiyse o lige dönmeli. */
let lastList = { href: "#/", label: "Tüm maçlar" };

/** Yalnızca takvimi yeniden çizer. Ay değiştirmek ya da takvimi açıp kapamak
    sayfanın geri kalanını ilgilendirmiyor; route() çağırmak listeyi ve bütün
    giriş animasyonlarını baştan oynatıyor, bu da sayfa yenileniyormuş gibi
    hissettiriyordu. */
function renderCalendar(direction = 0) {
  const wrap = document.querySelector(".cal-wrap");
  const ctx = state.calCtx;
  if (!wrap || !ctx) return route();

  const button = wrap.querySelector("[data-cal]");
  if (button) button.setAttribute("aria-expanded", String(state.calOpen));

  const existing = wrap.querySelector(".cal");
  document.body.classList.toggle("cal-open", state.calOpen);
  if (!state.calOpen) {
    if (existing) existing.remove();
    wrap.querySelector(".cal-scrim")?.remove();
    return;
  }

  // Ay değişiminde kutu yerinde kalıp yalnızca içeriği yenileniyor. Kutuyu
  // silip yeniden eklemek açılış animasyonunu baştan oynatıyor ve takvim
  // kapanıp açılıyormuş gibi görünüyordu.
  if (existing && direction) {
    existing.innerHTML = calendarInner(ctx.dates, ctx.selected, ctx.counts);
    const grid = existing.querySelectorAll(".cal-grid")[1];
    if (grid) {
      grid.style.setProperty("--dir", String(direction));
      grid.classList.add("cal-slide");
    }
    return;
  }

  if (existing) existing.remove();
  wrap.querySelector(".cal-scrim")?.remove();
  wrap.insertAdjacentHTML("beforeend",
    calendarHTML(ctx.dates, ctx.selected, ctx.counts));
}

let lastMatchRouteId = "";
let pendingStinger = null;

async function route() {
  const version = ++routeVersion;
  const view = el("view");
  const parts = location.hash.replace(/^#\/?/, "").split("/").filter(Boolean);
  const isMatchRoute = parts[0] === "mac" && Boolean(parts[1]);
  const isLeagueRoute = parts[0] === "lig" && Boolean(parts[1]);
  const isTeamRoute = parts[0] === "takim" && Boolean(parts[1]);
  const leagueRouteCode = isLeagueRoute ? decodeURIComponent(parts[1]) : "";
  const teamRouteId = isTeamRoute ? decodeURIComponent(parts[1]) : "";
  const matchRouteId = isMatchRoute ? decodeURIComponent(parts[1]) : "";
  const showMatchLoader = isMatchRoute && matchRouteId !== lastMatchRouteId;

  // Lig, takım/ülke veya ana sayfa etkileşimlerinde TV yayın geçişi
  let stingerWait = null;
  const stingerReq = pendingStinger;
  pendingStinger = null;
  if (view.dataset.painted) {
    if (stingerReq?.code || stingerReq?.imgSrc) {
      stingerWait = playLeagueStinger(stingerReq.code || "", stingerReq);
    } else if (isLeagueRoute && location.hash !== lastHash) {
      const metaNow = await getJSON("meta.json").catch(() => null);
      const lgName = metaNow?.leagues?.find((l) => l.code === leagueRouteCode)?.name ?? "";
      stingerWait = playLeagueStinger(leagueRouteCode, { name: lgName, direction: 1 });
    } else if (isTeamRoute && location.hash !== lastHash) {
      const [teamsNow, metaNow] = await Promise.all([
        loadTeams().catch(() => []),
        getJSON("meta.json").catch(() => null),
      ]);
      const t = teamsNow.find((x) => x.id === teamRouteId);
      const tabSuffix = parts[2] === "fikstur" ? " · Fikstür"
        : parts[2] === "puan" ? " · Puan Durumu" : "";
      stingerWait = playLeagueStinger(t?.league || "", {
        name: t ? `${t.name}${tabSuffix}` : "",
        imgSrc: `assets/teams/${encodeURIComponent(teamRouteId)}.png`,
        direction: 1,
      });
    } else if (isMatchRoute && matchRouteId === lastMatchRouteId && location.hash !== lastHash) {
      const hero = view.querySelector(".match-hero");
      const tNodes = hero ? [...hero.querySelectorAll(".hero-team .team-name[data-team]")] : [];
      if (tNodes.length === 2) {
        const prevTab = (lastHash || "").split("/")[3] ?? "";
        const nextTab = parts[2] ?? "";
        const tabOrder = { "": 0, kadro: 1, tahmin: 2 };
        const dir = (tabOrder[nextTab] ?? 0) < (tabOrder[prevTab] ?? 0) ? -1 : 1;
        const tabLabel = nextTab === "kadro" ? "Kadro"
          : nextTab === "tahmin" ? "Tahmin" : "Maç";
        stingerWait = playMatchStinger({
          homeId: tNodes[0].dataset.team,
          awayId: tNodes[1].dataset.team,
          homeName: tNodes[0].textContent.trim(),
          awayName: tNodes[1].textContent.trim(),
          label: tabLabel,
          direction: dir,
        });
      }
    } else if ((!parts.length || parts[0] === "model") && location.hash !== lastHash) {
      stingerWait = playLeagueStinger("__brand__", {
        name: parts[0] === "model" ? "Model İsabeti" : "Ballinc",
        direction: 1,
      });
    }
  }
  const matchOpen = pendingMatchOpen ?? (isMatchRoute ? matchClashCache.get(matchRouteId) : null);
  pendingMatchOpen = null;
  if (isMatchRoute && matchOpen) rememberMatchClash(matchRouteId, matchOpen);
  let usedClashLoader = false;
  if (showMatchLoader && view.dataset.painted) {
    if (matchOpen && openMatchClashLoader(matchOpen)) {
      usedClashLoader = true;
    } else {
      showBootLoader("Maç verileri yükleniyor…");
    }
  } else {
    setBootProgress(12, isMatchRoute ? "Maç verileri hazırlanıyor…" : "Sayfa verileri hazırlanıyor…");
  }
  // İlk boyamada yükleniyor göster; sonrasında mevcut içerik yerinde kalsın.
  // Her gezinmede ekranı boşaltmak sayfa yenileniyormuş gibi hissettiriyordu.
  if (!view.dataset.painted) {
    view.innerHTML = `<div class="loading" role="status" aria-label="Sayfa yükleniyor">
      <div class="loading-cradle" aria-hidden="true">
        <span class="loading-rail"></span>
        <span class="loading-pendulum swing-left"><span class="loading-cord"></span><span class="loading-ball"><svg viewBox="0 0 32 32" aria-hidden="true"><use href="#loading-football"/></svg></span></span>
        <span class="loading-pendulum"><span class="loading-cord"></span><span class="loading-ball"><svg viewBox="0 0 32 32" aria-hidden="true"><use href="#loading-football"/></svg></span></span>
        <span class="loading-pendulum"><span class="loading-cord"></span><span class="loading-ball"><svg viewBox="0 0 32 32" aria-hidden="true"><use href="#loading-football"/></svg></span></span>
        <span class="loading-pendulum"><span class="loading-cord"></span><span class="loading-ball"><svg viewBox="0 0 32 32" aria-hidden="true"><use href="#loading-football"/></svg></span></span>
        <span class="loading-pendulum swing-right"><span class="loading-cord"></span><span class="loading-ball"><svg viewBox="0 0 32 32" aria-hidden="true"><use href="#loading-football"/></svg></span></span>
      </div>
      <span class="loading-label">Yükleniyor…</span>
    </div>`;
  }

  try {
    let html;
    if (parts[0] === "lig" && parts[1]) {
      html = await viewLeague(decodeURIComponent(parts[1]), parts[2]);
    } else if (parts[0] === "mac" && parts[1]) {
      html = await viewMatch(decodeURIComponent(parts[1]), parts[2]);
    } else if (parts[0] === "takim" && parts[1]) {
      html = await viewTeam(decodeURIComponent(parts[1]), parts[2]);
    } else if (parts[0] === "model") {
      html = await viewModel();
    } else {
      html = await viewHome();
    }
    if (stingerWait) await stingerWait;
    if (version !== routeVersion) return;
    view.innerHTML = html;
    view.dataset.painted = "1";
    setBootProgress(55, "Maç fikstürü yüklendi…");
    // Filtre yalnızca ana sayfada var; başka görünüme geçilince kalıntı
    // kalmasın (kap #view dışında olduğu için kendiliğinden temizlenmiyor).
    if (parts.length) {
      state.filterOpen = false;
      state.couponOpen = false;
      el("filter-host").innerHTML = "";
    }
    document.body.classList.toggle("cal-open", state.calOpen);
    document.body.classList.toggle("filter-open", state.filterOpen);
    lastMatchRouteId = matchRouteId;
    // Gerçek gezinmede sayfa başına dön. Gün/hafta seçimi gibi yerinde
    // durum değişikliklerinde kaydırma korunuyor, yoksa listede aşağıdayken
    // gün değiştirmek kullanıcıyı yukarı fırlatırdı.
    if (location.hash !== lastHash) {
      // Görünüm değişti: daha önce burada kaldığımız yer varsa oraya,
      // yoksa en üste.
      window.scrollTo(0, scrollMemory.get(location.hash) ?? 0);
      lastHash = location.hash;
    }
    tidyHomeUrl();
    scrollSelectedIntoView();
  } catch (err) {
    if (version !== routeVersion) return;
    view.innerHTML = `<div class="empty">Veri yüklenemedi.<br>
      <span class="muted">${esc(err.message)}</span></div>`;
  }
  await paintNav();
  hydrateSlipQuickOdds();
  // Proxy adresi meta.json'dan paintNav içinde ayarlanıyor; ilk canlı isteği
  // bundan önce başlarsa yanlışlıkla FotMob'a doğrudan gidiyor.
  applyLive();
  if (isMatchRoute) {
    const needsLive = !liveTimer || liveScopeSignature() !== lastLiveScope;
    if (needsLive) {
      setBootProgress(70, "Canlı veriler bekleniyor…");
      startBootProgress("Canlı veriler bekleniyor…");
      if (!liveTimer) await startLive();
      else await refreshLive();
      if (version !== routeVersion) return;
      const heroNode = view.querySelector(".match-hero[data-live]");
      if (heroNode && liveData.get(heroNode.dataset.live)) {
        view.innerHTML = await viewMatch(matchRouteId, parts[2]);
        if (version !== routeVersion) return;
      }
      applyLive();
    }
    setBootProgress(82, "Maç detayları yükleniyor…");
    startBootProgress("Maç detayları yükleniyor…");
    await Promise.race([
      fillMatchDetail(),
      new Promise((resolve) => setTimeout(resolve, 6_000)),
    ]);
    if (version !== routeVersion) return;
    if (usedClashLoader) closeMatchClashLoader();
    finishBootLoader("Maç verileri hazır");
    return;
  }
  if (liveTimer) {
    paintGoals();
    if (liveScopeSignature() !== lastLiveScope) {
      refreshLive();
    }
  }
  setBootProgress(78, "Canlı maçlar bekleniyor…");
  startBootProgress("Canlı maçlar bekleniyor…");
  startLive().then((success) => {
    finishBootLoader(success
      ? "Canlı maç kontrolü tamamlandı"
      : "Canlı veri alınamadı, tekrar denenecek");
  });
}

/** Seçili hafta/gün şeridin görünmeyen kısmındaysa kendiliğinden ortalansın. */
function scrollSelectedIntoView() {
  const track = document.querySelector(".weeks");
  if (track) track.classList.toggle("scrollable", track.scrollWidth > track.clientWidth + 4);
  const active = document.querySelector('.weeks .week-chip[aria-pressed="true"]');
  if (active) active.scrollIntoView({ block: "nearest", inline: "center" });
}

/* İçerik tıklamaları. Hem #view'e hem filtre kabına bağlı: filtre paneli
   yığınlama bağlamı sorunu yüzünden #view dışına taşındı ve yalnızca
   #view'e bağlı kalsaydı lig seçimi tıklamaları hiç ulaşmayacaktı. */
const onContentClick = (event) => {
  // Yalnızca takım ADINA basıldığında takım sayfasına gidiliyor. Satırın
  // kalanı maça gitmeye devam ediyor. Satır zaten bir <a> olduğu için isim
  // içine ikinci bir <a> konulamıyor (geçersiz HTML); bu yüzden tıklama
  // burada yakalanıp varsayılan gezinme iptal ediliyor.
  const teamName = event.target.closest("[data-team]");
  if (teamName) {
    event.preventDefault();
    event.stopPropagation();
    location.hash = `#/takim/${encodeURIComponent(teamName.dataset.team)}`;
    return;
  }

  const star = event.target.closest("[data-fav]");
  if (star) {
    toggleFavourite(star.dataset.fav);
    return route();
  }

  // Maç yıldızı satırın içinde ve satırın tamamı bir bağlantı; varsayılan
  // davranış engellenmezse yıldıza basmak maç sayfasını açardı.
  // Sekme değişimi route() çağırmıyor: amaç anında tepki vermek.
  const tab = event.target.closest("[data-daytab]");
  if (tab) {
    state.dayTab = tab.dataset.daytab;
    return applyDayFilter();
  }

  // Tahmin sekmesi kategori filtresi (Tümü / Gol & Skor / Korner / Piyasa & Analiz)
  const pitchBtn = event.target.closest("[data-pitch-3d]");
  if (pitchBtn) {
    state.pitch3d = state.pitch3d === false;
    const stage = pitchBtn.closest(".pitch-stage");
    const pitch = stage?.querySelector(".pitch");
    stage?.classList.toggle("mode-3d", state.pitch3d);
    pitch?.classList.toggle("is-3d", state.pitch3d);
    pitchBtn.classList.toggle("on", state.pitch3d);
    pitchBtn.setAttribute("aria-pressed", String(state.pitch3d));
    pitchBtn.innerHTML = `<span aria-hidden="true">${state.pitch3d ? "◈" : "▢"}</span> ${state.pitch3d ? "3D Stadyum" : "2D Saha"}`;
    if (pitch && !state.pitch3d) {
      pitch.style.removeProperty("--px");
      pitch.style.removeProperty("--py");
    }
    return;
  }

  const predCat = event.target.closest("[data-pred-cat]");
  if (predCat) {
    const cat = predCat.dataset.predCat;
    const nav = predCat.closest(".pred-nav");
    nav?.querySelectorAll("[data-pred-cat]").forEach((btn) => {
      const on = btn.dataset.predCat === cat;
      btn.classList.toggle("on", on);
      btn.setAttribute("aria-pressed", String(on));
    });
    el("view")?.querySelectorAll("[data-pred-panel]").forEach((panel) => {
      panel.hidden = cat !== "all" && panel.dataset.predPanel !== cat;
    });
    return;
  }

  // İnteraktif gol Alt/Üst barajı seçici
  const goalLineBtn = event.target.closest("[data-goal-line]");
  if (goalLineBtn) {
    const box = goalLineBtn.closest("[data-goal-box]");
    if (!box) return;
    const line = Number(goalLineBtn.dataset.goalLine);
    const lambda = Number(box.dataset.lambda);
    const over25 = Number(box.dataset.over25);
    const over = line === 2.5 && Number.isFinite(over25)
      ? over25
      : poissonOver(lambda, line);
    const under = Math.max(0, 1 - over);
    box.querySelectorAll("[data-goal-line]").forEach((btn) => {
      const on = btn === goalLineBtn;
      btn.classList.toggle("on", on);
      btn.setAttribute("aria-pressed", String(on));
    });
    const tag = box.querySelector(".cs-pick-tag");
    if (tag) {
      tag.textContent = `${line} ${over >= 0.5 ? "ÜST" : "ALT"} · %${pct(Math.max(over, under))}`;
    }
    const host = box.querySelector(".cs-gauge-host");
    if (host) host.innerHTML = dualGaugeHTML(`${line} Alt`, under, `${line} Üst`, over);
    return;
  }

  // Korner tablosu: kapsam seçici (Toplam / İlk Yarı / Ev / Deplasman)
  const cornerScopeBtn = event.target.closest("[data-corner-scope]");
  if (cornerScopeBtn) {
    const box = cornerScopeBtn.closest("[data-corner-studio]");
    if (!box) return;
    const scopes = JSON.parse(box.dataset.scopes || "[]");
    const target = scopes.find((s) => s.key === cornerScopeBtn.dataset.cornerScope);
    if (!target) return;
    box.dataset.activeScope = target.key;
    box.querySelectorAll("[data-corner-scope]").forEach((btn) => {
      const on = btn === cornerScopeBtn;
      btn.classList.toggle("on", on);
      btn.setAttribute("aria-pressed", String(on));
    });
    const host = box.querySelector("[data-corner-hist-host]");
    if (host) host.innerHTML = cornerTableHTML(target);
    return;
  }

  // İnteraktif skor ısı haritası hücresi
  const scoreCell = event.target.closest("[data-score-cell]");
  if (scoreCell) {
    const wrap = scoreCell.closest(".sm-wrap");
    if (!wrap) return;
    wrap.querySelectorAll(".sm-cell.on").forEach((c) => c.classList.remove("on"));
    scoreCell.classList.add("on");
    const [h, a] = scoreCell.dataset.scoreCell.split("-").map(Number);
    const p = Number(scoreCell.dataset.scoreProb);
    const homeName = scoreCell.dataset.homeName ?? "Ev";
    const awayName = scoreCell.dataset.awayName ?? "Deplasman";
    const res = h > a ? `${homeName} kazanır` : h < a ? `${awayName} kazanır` : "Beraberlik";
    const ou = h + a > 2.5 ? "2.5 Üst" : "2.5 Alt";
    const btts = h > 0 && a > 0 ? "KG Var" : "KG Yok";
    const inspector = wrap.querySelector("#score-inspector");
    if (inspector) {
      inspector.innerHTML = `<b>${h} - ${a}</b><span>%${(p * 100).toFixed(1)}</span><em>${esc(res)} · ${ou} · ${btts}</em>`;
    }
    return;
  }

  const lstar = event.target.closest("[data-favleague]");
  if (lstar) {
    event.preventDefault();
    event.stopPropagation();
    toggleFavLeague(lstar.dataset.favleague);
    return route();
  }

  const mstar = event.target.closest("[data-favmatch]");
  if (mstar) {
    event.preventDefault();
    event.stopPropagation();
    toggleFavMatch(mstar.dataset.favmatch);
    return route();
  }

  const day = event.target.closest("[data-day]");
  if (day) {
    const prevDay = state.day ?? todayKey();
    const nextDay = day.dataset.day;
    if (nextDay !== prevDay) {
      pendingStinger = {
        code: "__brand__",
        name: dayLabel(`${nextDay}T12:00:00Z`),
        direction: nextDay < prevDay ? -1 : 1,
      };
    }
    state.day = nextDay;
    // Şeritten seçildiyse şerit yerinde kalsın (tıklanan gün zaten görünür);
    // takvimden seçildiyse şerit o günün etrafına yeniden konumlansın.
    if (!day.classList.contains("day-btn")) state.stripStart = null;
    state.calOpen = false;
    state.calMonth = null;
    return route();
  }

  // Takvimle ilgili tıklamalar işaretleniyor: renderCalendar() eski takvimi
  // DOM'dan siliyor, olay document'a kabardığında `event.target` artık kopmuş
  // oluyor ve closest(".cal-wrap") null dönüyor — dışarı tıklama sanılıp
  // takvim hemen kapanıyordu.
  // Bulanık katman .cal-wrap içinde olduğu için "dışarı tıklama" sayılmıyor;
  // ayrıca ele alınması gerekiyor.
  if (event.target.classList.contains("cal-scrim")) {
    event.insideCalendar = true;
    state.calOpen = false;
    return renderCalendar();
  }

  const calToggle = event.target.closest("[data-cal]");
  if (calToggle) {
    event.insideCalendar = true;
    state.calOpen = !state.calOpen;
    if (state.calOpen) state.calMonth = null;
    return renderCalendar();
  }

  const calMonth = event.target.closest("[data-calmonth]");
  if (calMonth) {
    event.insideCalendar = true;
    const target = calMonth.dataset.calmonth;
    const current = state.calMonth ?? state.calCtx?.selected?.slice(0, 7) ?? target;
    state.calMonth = target;
    return renderCalendar(target > current ? 1 : -1);
  }

  // Katman .filter-wrap içinde olduğu için "dışarı tıklama" sayılmıyor.
  if (event.target.classList.contains("filter-scrim")) {
    event.insideFilter = true;
    state.filterOpen = false;
    return route();
  }

  if (event.target.closest("[data-coupon-open]")) {
    event.insideFilter = true;
    return openCouponModal();
  }

  const couponDay = event.target.closest("[data-coupon-day]");
  if (couponDay) {
    state.couponDay = couponDay.dataset.couponDay;
    return renderCouponBody();
  }

  const couponStake = event.target.closest("[data-coupon-stake]");
  if (couponStake) {
    state.couponStake = Number(couponStake.dataset.couponStake) || 100;
    return renderCouponBody();
  }

  const importCoupon = event.target.closest("[data-import-coupon]");
  if (importCoupon) {
    const coupon = lastAutoCoupons[importCoupon.dataset.importCoupon];
    if (coupon?.picks?.length) {
      const items = coupon.picks.map((pick) => {
        const m = pick.match;
        const hn = m.home.short || m.home.name;
        const an = m.away.short || m.away.name;
        const lbl = pick.outcome === "1" ? `MS 1 (${hn})`
          : pick.outcome === "2" ? `MS 2 (${an})` : "MS X (Ber.)";
        return {
          matchId: m.id,
          homeId: m.home.id,
          awayId: m.away.id,
          homeName: hn,
          awayName: an,
          kickoff: m.kickoff,
          league: pick.league,
          marketKey: pick.outcome,
          marketLabel: lbl,
          prob: pick.probability,
        };
      });
      saveSlip(items);
      state.couponOpen = false;
      el("filter-host").innerHTML = "";
      toast(`${items.length} maç kişisel kupon sepetine aktarıldı`);
    }
    return;
  }

  if (event.target.closest("[data-coupon-close]")
      || event.target.classList.contains("coupon-scrim")) {
    state.couponOpen = false;
    el("filter-host").innerHTML = "";
    return;
  }

  const slipDrawerToggle = event.target.closest("[data-slip-drawer-toggle]");
  if (slipDrawerToggle) {
    const drawer = document.querySelector("[data-slip-drawer]");
    if (drawer) {
      const opening = drawer.hidden;
      drawer.hidden = !opening;
      slipDrawerToggle.setAttribute("aria-expanded", String(opening));
      slipDrawerToggle.classList.toggle("open", opening);
    }
    return;
  }

  const slipPickBtn = event.target.closest("[data-slip-pick]");
  if (slipPickBtn) {
    const raw = slipPickBtn.dataset.slipPick;
    if (raw) {
      try {
        const pick = JSON.parse(raw);
        toggleSlipPick(pick);
      } catch { /* ignore */ }
    }
    return;
  }

  const slipRemove = event.target.closest("[data-slip-remove]");
  if (slipRemove) {
    removeSlipPick(slipRemove.dataset.slipRemove);
    return;
  }

  if (event.target.closest("[data-slip-clear]")) {
    clearSlip();
    return;
  }

  if (event.target.closest("[data-slip-close]")
      || event.target.classList.contains("slip-scrim")) {
    closeSlipModal();
    return;
  }

  const copySlip = event.target.closest("[data-copy-slip]");
  if (copySlip) {
    const slip = loadSlip();
    if (!slip.length) return;
    const lines = slip.map((s) => `${s.homeName} - ${s.awayName} · ${s.marketLabel} (%${pct(s.prob)})`);
    const combined = slip.reduce((acc, s) => acc * (s.prob || 0), 1);
    const text = `Ballinc Kuponum (${slip.length} maç)\n${lines.join("\n")}\nBirleşik model olasılığı: %${(combined * 100).toFixed(1)}`;
    navigator.clipboard?.writeText(text).then(() => {
      copySlip.textContent = "Kopyalandı ✓";
      setTimeout(() => { copySlip.textContent = "Kuponu kopyala"; }, 1600);
    }).catch(() => {});
    return;
  }

  const copyCoupon = event.target.closest("[data-copy-coupon]");
  if (copyCoupon) {
    const card = copyCoupon.closest("[data-coupon-card]");
    const title = card.querySelector("h2")?.textContent ?? "Kupon";
    const total = card.querySelector(".coupon-total")?.textContent ?? "";
    const rows = [...card.querySelectorAll(".coupon-match")].map((row) => {
      const match = row.querySelector(".cm-meta b")?.textContent ?? "";
      const out = row.querySelector(".cp-chip i")?.textContent ?? "";
      const odds = row.querySelector(".cp-chip b")?.textContent ?? "";
      return `${match} — ${out} (${odds})`;
    });
    const text = `${title}\n${rows.join("\n")}\nToplam: ${total}`;
    navigator.clipboard?.writeText(text).then(() => {
      copyCoupon.textContent = "Kopyalandı ✓";
      setTimeout(() => { copyCoupon.textContent = "Kopyala"; }, 1600);
    }).catch(() => {});
    return;
  }

  const jumpPred = event.target.closest("[data-jump-pred]");
  if (jumpPred) {
    const cat = jumpPred.dataset.jumpPred;
    const targetTab = document.querySelector(`.pred-nav [data-pred-cat="${CSS.escape(cat)}"]`);
    if (targetTab) {
      targetTab.click();
      targetTab.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
    return;
  }

  const sm3dBtn = event.target.closest("[data-sm-3d]");
  if (sm3dBtn) {
    const wrap = sm3dBtn.closest(".sm-wrap");
    if (wrap) {
      const next = !wrap.classList.contains("is-3d-mode");
      wrap.classList.toggle("is-3d-mode", next);
      const stage = wrap.querySelector(".sg-3d-stage");
      const cols = wrap.querySelector(".sg-cols");
      if (stage) stage.hidden = !next;
      if (cols) cols.hidden = next;
      sm3dBtn.setAttribute("aria-pressed", String(next));
      sm3dBtn.classList.toggle("on", next);
      sm3dBtn.textContent = next ? "2D Liste" : "3D Sütunlar";
    }
    return;
  }

  const filterToggle = event.target.closest("[data-filter]");
  if (filterToggle) {
    event.insideFilter = true;
    state.filterOpen = filterToggle.dataset.filter === "close" ? false : !state.filterOpen;
    return route();
  }

  const toggleLeague = event.target.closest("[data-toggle-league]");
  if (toggleLeague) {
    event.insideFilter = true;
    const code = toggleLeague.dataset.toggleLeague;
    const set = hiddenLeagues();
    if (set.has(code)) set.delete(code); else set.add(code);
    setHiddenLeagues(set);
    return route();
  }

  if (event.target.closest("[data-league-all]")) {
    event.insideFilter = true;
    setHiddenLeagues(new Set());
    return route();
  }

  // Yirmi yarışma açıkken günün listesi uzun oluyor; tek dokunuşla altı ana
  // lige dönmek, hepsini tek tek kapatmaktan iyi.
  if (event.target.closest("[data-league-main]")) {
    event.insideFilter = true;
    // Tıklama işleyicisi eşzamanlı; meta zaten önbellekte ama söz veriyor.
    return getJSON("meta.json").then((meta) => {
      setHiddenLeagues(new Set(meta.leagues.filter((l) => l.tier).map((l) => l.code)));
      return route();
    });
  }

  const strip = event.target.closest("[data-strip]");
  if (strip) {
    state.stripStart = (state.stripStart ?? 0) + Number(strip.dataset.strip) * STRIP_DAYS;
    return route();
  }

  const chip = event.target.closest(".week-chip");
  if (chip) {
    const nextWeek = Number(chip.dataset.week);
    const dir = state.week != null && nextWeek < state.week ? -1 : 1;
    state.week = nextWeek;
    const lp = location.hash.replace(/^#\/?/, "").split("/").filter(Boolean);
    if (lp[0] === "lig" && lp[1]) {
      pendingStinger = { code: decodeURIComponent(lp[1]), name: `${nextWeek}. Hafta`, direction: dir };
    }
    return route();
  }

  const weekNav = event.target.closest("[data-weeknav]");
  if (weekNav) {
    const chips = [...document.querySelectorAll(".week-chip")].map((c) => Number(c.dataset.week));
    const current = chips.indexOf(state.week ?? chips[chips.length - 1]);
    const dir = Number(weekNav.dataset.weeknav);
    const next = clamp(current + dir, 0, chips.length - 1);
    state.week = chips[next];
    const lp = location.hash.replace(/^#\/?/, "").split("/").filter(Boolean);
    if (lp[0] === "lig" && lp[1]) {
      pendingStinger = { code: decodeURIComponent(lp[1]), name: `${state.week}. Hafta`, direction: dir < 0 ? -1 : 1 };
    }
    return route();
  }
};

// Maç satırına veya öne çıkan kartına tıklandığında iki takımın kimliğini yakala:
// loading ekranı yerine çapraz yıldırım çarpışması hemen başlasın.
document.addEventListener("click", (event) => {
  const link = event.target.closest('a[href^="#/mac/"]');
  if (!link) return;
  if (link.dataset.clashHome && link.dataset.clashAway) {
    pendingMatchOpen = {
      homeId: link.dataset.clashHome,
      awayId: link.dataset.clashAway,
      homeName: link.dataset.clashHn || "",
      awayName: link.dataset.clashAn || "",
    };
    return;
  }
  const tNodes = [...link.querySelectorAll(".team-name[data-team]")];
  if (tNodes.length >= 2) {
    pendingMatchOpen = {
      homeId: tNodes[0].dataset.team,
      awayId: tNodes[1].dataset.team,
      homeName: tNodes[0].textContent.trim(),
      awayName: tNodes[1].textContent.trim(),
    };
  }
}, true);

el("view").addEventListener("click", onContentClick);
el("filter-host").addEventListener("click", onContentClick);

// 3D Günün Öne Çıkanları & İlk 3 kartları fare paralaksı (geniş spotlight kartları sabit kalır)
(() => {
  const view = el("view");
  if (!view) return;
  let activeEl = null;

  view.addEventListener("pointermove", (e) => {
    if (e.pointerType === "touch" || !isMotionEnabled()) return;
    const target = e.target.closest(".hl-card, .top3-card");
    if (activeEl && activeEl !== target) {
      activeEl.classList.remove("is-tilting");
      activeEl.style.removeProperty("--rx");
      activeEl.style.removeProperty("--ry");
      activeEl = null;
    }
    if (!target) return;
    activeEl = target;
    const r = target.getBoundingClientRect();
    const nx = (e.clientX - r.left) / Math.max(1, r.width);
    const ny = (e.clientY - r.top) / Math.max(1, r.height);
    target.classList.add("is-tilting");
    const mulX = target.classList.contains("hl-card") ? 10 : 9;
    const mulY = target.classList.contains("hl-card") ? 12 : 11;
    const rx = (0.5 - ny) * mulX;
    const ry = (nx - 0.5) * mulY;
    target.style.setProperty("--rx", `${rx.toFixed(2)}deg`);
    target.style.setProperty("--ry", `${ry.toFixed(2)}deg`);
    target.style.setProperty("--mx", `${(nx * 100).toFixed(1)}%`);
    target.style.setProperty("--my", `${(ny * 100).toFixed(1)}%`);
  }, { passive: true });

  view.addEventListener("pointerleave", () => {
    if (!activeEl) return;
    activeEl.classList.remove("is-tilting");
    activeEl.style.removeProperty("--rx");
    activeEl.style.removeProperty("--ry");
    activeEl = null;
  });
})();

// Takvim dışına tıklayınca kapansın; Esc de kapatsın.
document.addEventListener("click", (event) => {
  // Panel artık .filter-wrap içinde değil; kendisine bakılıyor.
  if (state.filterOpen && !event.insideFilter
      && !event.target.closest(".filter-panel, .filter-wrap")) {
    state.filterOpen = false;
    route();
    return;
  }
  if (!state.calOpen) return;
  if (event.insideCalendar) return;
  if (event.target.closest(".cal-wrap")) return;
  state.calOpen = false;
  renderCalendar();
});

document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape") return;
  if (state.couponOpen) {
    state.couponOpen = false;
    el("filter-host").innerHTML = "";
    return;
  }
  if (state.filterOpen) {
    state.filterOpen = false;
    route();
    return;
  }
  if (state.calOpen) {
    state.calOpen = false;
    renderCalendar();
  }
});

async function paintNav() {
  const meta = await getJSON("meta.json");
  const parts = location.hash.replace(/^#\/?/, "").split("/").filter(Boolean);
  const active = parts[0] === "lig" ? decodeURIComponent(parts[1]) : "";

  // Üst çubukta yalnızca ana ligler. Yirmi yarışmayı buraya dizmek çubuğu
  // kullanılamaz hale getirirdi; Avrupa kupaları ve besleyici ligler menüde
  // ve lig filtresinde.
  const others = meta.leagues.filter((l) => l.tier);
  const otherActive = others.some((l) => l.code === active);
  el("league-nav").innerHTML = meta.leagues.filter((l) => !l.tier).map((l) => {
    const current = l.code === active ? ' aria-current="page"' : "";
    // Dar ekranda yazı gizlenip yalnızca logo kalıyor; başlık nitelikleri
    // adı erişilebilir tutuyor.
    return `<a class="league-tab" href="#/lig/${encodeURIComponent(l.code)}"${current}
       title="${esc(l.name)}">${leagueLogo(l.code)}<span>${esc(l.name)}</span></a>`;
  }).join("");

  // Avrupa kupaları ve besleyici ligler üst çubuğa sığmıyor; menüyü açan bir
  // giriş, onlara ulaşmanın tek yolu şeridi kaydırmak olmasın diye.
  el("more-leagues").innerHTML = others.length
    ? `<button class="league-tab more-tab" type="button" data-more
               aria-controls="more-panel" aria-expanded="false"${
                 otherActive ? ' aria-current="page"' : ""}>
         <span class="more-dots" aria-hidden="true">⋯</span>
         <span class="more-label">Diğer ligler</span><b>${others.length}</b></button>`
    : "";

  const card = (l) => {
    const current = l.code === active ? ' aria-current="page"' : "";
    const soon = !l.upcoming;
    return `<a class="more-card${soon ? " is-soon" : ""}" href="#/lig/${encodeURIComponent(l.code)}"${current}>
      ${leagueLogo(l.code)}
      <span class="mc-name">${esc(l.name)}</span>
      <span class="mc-count${soon ? "" : " is-active"}">${l.upcoming ? `${l.upcoming} maç` : "yakında"}</span>
    </a>`;
  };
  const section = (tier, title, { collapsible = false } = {}) => {
    const rows = others.filter((l) => l.tier === tier);
    if (!rows.length) return "";
    const activeCount = rows.filter((l) => l.upcoming > 0).length;
    if (collapsible && activeCount === 0) {
      return `<details class="more-details">
        <summary class="more-group more-summary">
          <span>${esc(title)}</span>
          <small>${rows.length} turnuva · yakında</small>
        </summary>
        <div class="more-grid">${rows.map(card).join("")}</div>
      </details>`;
    }
    return `<div class="more-group">${esc(title)}</div>
      <div class="more-grid">${rows.map(card).join("")}</div>`;
  };
  el("more-panel").innerHTML = `<div class="wrap">
    ${section(1, "Avrupa kupaları")}${section(4, "Alt ligler")}${section(2, "Diğer ligler")}${section(3, "Milli Takımlar", { collapsible: true })}</div>`;

  const onHome = !parts.length;
  const homeItem = `<a class="drawer-item"${onHome ? ' aria-current="page"' : ""} href="#/">
      <span class="d-icon" aria-hidden="true">⚽</span><span>Tüm maçlar</span>
      <span class="d-count">${meta.leagues.reduce((n, l) => n + l.upcoming, 0)} maç</span></a>
    <div class="drawer-sep"></div>`;

  const item = (l) => {
    const current = l.code === active ? ' aria-current="page"' : "";
    const count = l.upcoming ? `${l.upcoming} maç` : "fikstür yok";
    return `<a class="drawer-item" href="#/lig/${encodeURIComponent(l.code)}"${current}>
      ${leagueLogo(l.code)}<span>${esc(l.name)}</span>
      <span class="d-count">${count}</span></a>`;
  };
  // Yirmi yarışma tek düz liste olarak okunmuyor; başlıklarla ayrılıyor.
  const group = (tier, title) => {
    const rows = meta.leagues.filter((l) => (l.tier ?? 0) === tier);
    if (!rows.length) return "";
    return `<div class="drawer-group">${esc(title)}</div>${rows.map(item).join("")}`;
  };
  el("drawer-nav").innerHTML = homeItem
    + group(0, "Ligler")
    + group(1, "Avrupa kupaları")
    + group(4, "Alt ligler")
    + group(2, "Diğer ligler")
    + group(3, "Milli Takımlar");

  const isLocalHost = location.hostname === "localhost"
    || location.hostname === "127.0.0.1";
  goalProxy = isLocalHost
    ? `${location.protocol}//${location.hostname}:8787/`
    : meta.goal_proxy || "";
  fallbackGoalProxy = isLocalHost ? (meta.goal_proxy || "") : "";

  el("generated-at").textContent = `Son güncelleme: ${new Date(meta.generated_at)
    .toLocaleString("tr-TR", { timeZone: TZ, dateStyle: "medium", timeStyle: "short" })}`;
}

// ─── Canlı skorlar ─────────────────────────────────────────────────────────
/* Site statik ve gecede bir güncelleniyor; canlı skor ise dakikalık veri
   ister. Tarayıcı FotMob'a doğrudan erişebildiği için (Origin gönderildiğinde
   CORS izni veriyor) ek sunucuya, proxy'ye ya da dakikalık deploy'a gerek
   yok. Çağrı başarısız olursa hiçbir şey bozulmaz: site zaten canlı veri
   olmadan tam çalışıyor. */

const LIVE_URL = "https://www.fotmob.com/api/data/matches?date=";
/* Golcü proxy'sinin adresi meta.json'dan geliyor (pipeline/config.py ->
   GOAL_PROXY_URL). Boşsa golcü gösterimi hiç denenmiyor. */
let goalProxy = "";
let fallbackGoalProxy = "";

/** Worker isteği. Yerel 8787 portu çalışmıyorsa meta.json'daki üretim
    worker'ına düşer ve sonraki isteklerde onu kullanır. */
async function fetchProxy(query) {
  const primary = goalProxy;
  if (!primary) throw new Error("proxy yok");
  try {
    return await fetch(`${primary}?${query}`, { cache: "no-store" });
  } catch (error) {
    if (fallbackGoalProxy && primary !== fallbackGoalProxy) {
      goalProxy = fallbackGoalProxy;
      return fetch(`${fallbackGoalProxy}?${query}`, { cache: "no-store" });
    }
    throw error;
  }
}
const MAX_ADDED_TIME = 20;   // bundan fazlası kaynağın saymaya devam etmesi
const LIVE_IDLE = 60_000;
const LIVE_ACTIVE = 25_000;   // canlı maç varken daha sık bak
let liveTimer = null;
let liveInterval = 0;
let liveData = new Map();
let liveFetchFailed = false;

/* Puan durumu ve sonuçlar sekmelerinde ekranda canlı maç satırı yok; o
   yüzden hangi liglerin çekilmesi gerektiğini görünüm ayrıca bildiriyor. */
let extraLiveLeagues = new Map();
let lastLiveScope = "";

function liveScopeSignature() {
  return liveDays()
    .map((d) => `${d}:${[...(extraLiveLeagues.get(d) ?? [])].sort().join(",")}`)
    .join("|");
}

function noteLiveDays(matches) {
  extraLiveLeagues = new Map();
  for (const match of matches ?? []) {
    if (!match.league) continue;
    const day = fotmobDay(match.kickoff);
    if (!extraLiveLeagues.has(day)) extraLiveLeagues.set(day, new Set());
    extraLiveLeagues.get(day).add(match.league);
  }
}

/* Gol bildirimi skor değişiminden anlaşılıyor; golcü bilgisine gerek yok.
   Sayfa ilk açıldığında bildirim çıkmıyor — o an zaten var olan skoru "yeni
   gol" sanmamak için. */
const previousScores = new Map();
let firstLivePass = true;

/* Bant üç olayda birden çıkıyor. Yazı ve renk dışında hepsi aynı; olayın
   ilgili taraftan süpürmesi, hangi takımı ilgilendirdiğini tek başına
   anlatıyor. */
const BALL_SVG = '<svg class="gf-ball-svg" viewBox="0 0 360 360" aria-hidden="true"><use href="#loading-football"/></svg>';
const GOAL_NET_SVG = `<svg class="gf-goal-svg" viewBox="0 0 46 64" fill="none" aria-hidden="true">
  <path class="gf-net-mesh" d="M12 6H42V58H12M20 6V58M28 6V58M36 6V58M12 16H42M12 26H42M12 36H42M12 46H42" stroke="currentColor" stroke-width="1.2" opacity=".42"/>
  <path class="gf-post" d="M10 4H43V60H10" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>
  <path class="gf-post-front" d="M10 4V60" stroke="currentColor" stroke-width="3.2" stroke-linecap="round"/>
</svg>`;

const FLASH_TEXT = {
  gol: {
    title: "GOL!",
    badge: "",
    hasGoal: true,
    runner: `<span class="gf-runner-ball">${BALL_SVG}</span>`,
  },
  iptal: {
    title: "GOL İPTAL",
    badge: "VAR",
    hasGoal: true,
    goalAtStart: true,
    runner: `<span class="gf-runner-cancel">${BALL_SVG}<i class="gf-slash" aria-hidden="true"></i></span>`,
  },
  kirmizi: {
    title: "KIRMIZI KART",
    badge: "",
    hasGoal: false,
    runner: '<span class="gf-runner-card" aria-hidden="true"></span>',
  },
};

const previousFinished = new Map();

function detectEvents() {
  const events = [];
  for (const [key, state] of liveData) {
    const home = state.home ?? 0, away = state.away ?? 0;
    const now = `${home}-${away}`;
    const before = previousScores.get(key);
    // Maç sonu bildirim üretiyor ama bant üretmiyor: FLASH_TEXT'te karşılığı yok.
    if (!firstLivePass && previousFinished.get(key) === false && state.finished) {
      events.push({ key, kind: "bitti" });
    }
    previousFinished.set(key, !!state.finished);
    if (!firstLivePass && before !== undefined && before !== now) {
      // Hangi tarafın attığı skor farkından belli oluyor, ayrı bir veriye
      // gerek yok.
      const [bh, ba] = before.split("-").map(Number);
      if (home > bh) events.push({ key, side: "home", kind: "gol" });
      if (away > ba) events.push({ key, side: "away", kind: "gol" });
      // Skor geri gittiyse VAR golü iptal etmiş.
      if (home < bh) events.push({ key, side: "home", kind: "iptal" });
      if (away < ba) events.push({ key, side: "away", kind: "iptal" });
    }
    previousScores.set(key, now);
  }
  firstLivePass = false;
  return events;
}

/** Bant ilgili taraftan süpürüyor: ev sahibi soldan sağa, deplasman sağdan
    sola. Yön satırdaki takım sırasıyla aynı olduğu için kimin olayı olduğunu
    ayrıca yazmaya gerek kalmıyor.

    İptal tek istisna: kutlamanın geri alınması olduğu için bant golün geldiği
    yönün tersine gidiyor. */
function extractFlashTeam(node, side) {
  const isAway = side === "away";
  const rowLines = node.querySelectorAll(".team-line");
  if (rowLines.length >= 2) {
    const line = rowLines[isAway ? 1 : 0];
    return {
      name: line.querySelector(".team-name")?.textContent?.trim() || "",
      crest: line.querySelector("img.crest")?.getAttribute("src") || "",
    };
  }
  const heroTeams = node.querySelectorAll(".hero-team");
  if (heroTeams.length >= 2) {
    const team = heroTeams[isAway ? 1 : 0];
    return {
      name: team.querySelector("a, span, strong, .hero-name")?.textContent?.trim() || "",
      crest: team.querySelector("img.crest")?.getAttribute("src") || "",
    };
  }
  return { name: "", crest: "" };
}

function renderFlashOnNode(node, { kind = "gol", side = "home" } = {}) {
  const cfg = FLASH_TEXT[kind];
  if (!node || !cfg) return;
  const fullScreen = node.classList.contains("match-hero");
  const host = fullScreen ? document.body : node;
  if (fullScreen) document.querySelector("body > .goal-flash.is-fullscreen")?.remove();
  else node.querySelector(".goal-flash")?.remove();

  const sweep = kind === "iptal" ? (side === "home" ? "away" : "home") : side;
  const team = extractFlashTeam(node, side);
  const flash = document.createElement("div");
  flash.className = `goal-flash kind-${kind} from-${sweep === "away" ? "away" : "home"}${fullScreen ? " is-fullscreen" : ""}`;
  const badgeHtml = cfg.badge ? `<span class="gf-badge">${cfg.badge}</span>` : "";
  const goalSide = cfg.goalAtStart
    ? (sweep === "away" ? "right" : "left")
    : (sweep === "away" ? "left" : "right");
  const goalHtml = cfg.hasGoal
    ? `<span class="gf-goal at-${goalSide}" aria-hidden="true">${GOAL_NET_SVG}</span>`
    : "";
  const wmHtml = team.crest
    ? `<div class="gf-watermark" aria-hidden="true"><img class="gf-wm-img" src="${esc(team.crest)}" alt=""></div>`
    : "";
  flash.innerHTML = `
    ${wmHtml}
    <div class="gf-track" aria-hidden="true">
      ${goalHtml}
      <span class="gf-runner">${cfg.runner}</span>
    </div>
    <div class="gf-inner">
      ${badgeHtml}
      <strong class="gf-title">${cfg.title}</strong>
    </div>`;
  host.appendChild(flash);
  if (isSoundEnabled()) playEventSound(kind);
  const prevTitle = document.title;
  if (fullScreen) {
    const names = [...node.querySelectorAll(".hero-team .team-name")].map((n) => n.textContent.trim());
    const liveState = node.dataset.live ? liveData.get(node.dataset.live) : null;
    const matchLabel = names.length === 2 ? `${names[0]} - ${names[1]}` : "";
    const scorePart = liveState?.ongoing && liveState.home != null && liveState.away != null
      ? ` ${liveState.home}-${liveState.away}` : "";
    const prefix = kind === "gol" ? `⚽ GOL!${scorePart}`
      : kind === "iptal" ? "VAR İPTAL"
      : "🟥 KIRMIZI!";
    setPageTitle(matchLabel ? `${prefix} · ${matchLabel}` : prefix);
  }
  const remove = () => {
    flash.remove();
    if (fullScreen && document.querySelector(".match-hero")) {
      const hero = document.querySelector(".match-hero");
      const names = [...hero.querySelectorAll(".hero-team .team-name")].map((n) => n.textContent.trim());
      const liveState = hero.dataset.live ? liveData.get(hero.dataset.live) : null;
      if (names.length === 2) {
        if (liveState?.ongoing && liveState.home != null && liveState.away != null) {
          setPageTitle(`${liveState.home}-${liveState.away} · ${names[0]} - ${names[1]} (${liveMinute(liveState)})`);
        } else {
          setPageTitle(`${names[0]} - ${names[1]}`);
        }
      } else {
        document.title = prevTitle;
      }
    }
  };
  flash.addEventListener("animationend", (e) => { if (e.target === flash) remove(); });
  setTimeout(remove, 12500);
}

function flashEvent(key, { kind = "gol", side = "home" } = {}) {
  const node = document.querySelector(`[data-live="${CSS.escape(key)}"]`);
  if (!node || node.querySelector(".goal-flash")) return;
  renderFlashOnNode(node, { kind, side });
}

// Local test yardımcısı: tarayıcı konsolundan veya alttaki önizleme çubuğundan
window.previewFlash = (kind = "gol", side = "home") => {
  const rows = [...document.querySelectorAll("a.match, .match-hero")];
  const visible = rows.find((el) => {
    const r = el.getBoundingClientRect();
    return r.top >= 40 && r.bottom <= window.innerHeight;
  }) || rows[0];
  if (visible) renderFlashOnNode(visible, { kind, side });
};

function mountLocalFlashDock() {
  const isLocal = location.hostname === "localhost" || location.hostname === "127.0.0.1";
  if (!isLocal || document.getElementById("local-flash-dock")) return;
  const dock = document.createElement("div");
  dock.id = "local-flash-dock";
  dock.className = "flash-dock";
  dock.innerHTML = `
    <span class="fd-label">Yayın önizleme</span>
    <button type="button" data-fk="gol" data-fs="home">⚽ Gol (Ev)</button>
    <button type="button" data-fk="gol" data-fs="away">⚽ Gol (Dep)</button>
    <button type="button" data-fk="iptal" data-fs="home">VAR İptal (Ev)</button>
    <button type="button" data-fk="iptal" data-fs="away">VAR İptal (Dep)</button>
    <button type="button" data-fk="kirmizi" data-fs="home">🟥 Kırmızı (Ev)</button>
    <button type="button" data-fk="kirmizi" data-fs="away">🟥 Kırmızı (Dep)</button>
    <button type="button" data-stinger="__brand__">🎬 Geçiş</button>
    <button type="button" data-sound-test="gol">🔊 Gol Sesi</button>
    <button type="button" data-sound-test="iptal">🔊 VAR Sesi</button>
    <button type="button" data-sound-test="kirmizi">🔊 Kırmızı Sesi</button>
    <button type="button" class="fd-close" aria-label="Kapat">×</button>`;
  dock.addEventListener("click", (e) => {
    const btn = e.target.closest("button");
    if (!btn) return;
    if (btn.classList.contains("fd-close")) { dock.remove(); return; }
    if (btn.dataset.soundTest) {
      playEventSound(btn.dataset.soundTest);
      return;
    }
    if (btn.dataset.stinger) {
      const lp = location.hash.replace(/^#\/?/, "").split("/").filter(Boolean);
      if (lp[0] === "mac") {
        const tNodes = [...document.querySelectorAll(".match-hero .hero-team .team-name[data-team]")];
        if (tNodes.length === 2) {
          playMatchStinger({
            homeId: tNodes[0].dataset.team,
            awayId: tNodes[1].dataset.team,
            homeName: tNodes[0].textContent.trim(),
            awayName: tNodes[1].textContent.trim(),
            label: "Kadro",
            direction: 1,
          });
          return;
        }
      }
      const code = lp[0] === "lig" && lp[1] ? decodeURIComponent(lp[1]) : "__brand__";
      playLeagueStinger(code, { name: code === "__brand__" ? "Ballinc" : code, direction: 1 });
      return;
    }
    window.previewFlash(btn.dataset.fk, btn.dataset.fs);
  });
  document.body.appendChild(dock);
}
if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", mountLocalFlashDock, { once: true });
} else {
  mountLocalFlashDock();
}

/* Golcü bilgisi ayrı bir uçta ve FotMob oraya CORS izni VERMİYOR (liste ucuna
   veriyor, matchDetails'e vermiyor — ikisi de tarayıcıdan test edildi). Yani
   canlı golcü bilgisi tarayıcıdan doğrudan alınamıyor; küçük bir proxy
   gerekiyor.

   worker/ altındaki Cloudflare Worker bu çağrıyı sunucu tarafında yapıyor ve
   yalnızca gol olaylarını döndürüyor. Adres ayarlı değilse golcü gösterimi
   sessizce atlanıyor; ilk başarısızlıkta da kendini kapatıyor ki dakikada bir
   boşuna istek atmasın. */
const goalCache = new Map();
const previousCards = new Map();
let goalsUnavailable = false;

async function fetchGoals(matchId, scoreKey) {
  if (goalsUnavailable || !goalProxy) throw new Error("golcü kaynağı yok");
  const cached = goalCache.get(matchId);
  if (cached && cached.scoreKey === scoreKey) return cached.events;

  let response;
  try {
    response = await fetchProxy(`matchId=${encodeURIComponent(matchId)}`);
  } catch (error) {
    goalsUnavailable = true;   // erişilemiyor: bir daha denemenin anlamı yok
    throw error;
  }
  if (!response.ok) throw new Error(`HTTP ${response.status}`);

  const payload = await response.json();
  const goals = (payload.goals ?? []).slice().sort((a, b) => a.minute - b.minute);
  const redCards = (payload.redCards ?? []).slice().sort((a, b) => a.minute - b.minute);

  const events = { goals, redCards };
  goalCache.set(matchId, { scoreKey, events });
  return events;
}

/** Kırmızı kart rozeti. Birden fazlaysa kartın içinde sayı yazıyor. */
function redCardBadge(cards) {
  if (!cards.length) return "";
  const title = cards.map((c) => `${c.name} ${c.minute}'`).join(", ");
  const count = cards.length > 1 ? cards.length : "";
  return `<span class="redcard" title="${esc(title)}">${count}</span>`;
}

/** Canlı dakika. Uzatmada "46" yerine "45+1" gösteriliyor: FotMob ham
    dakikayı veriyor (`short`) ve devre sonunu ayrı alanda (`maxTime`).
    `addedTime` alanına güvenilmiyor — canlı maçlarda hep 0 geliyor. */
function liveMinute(state) {
  const raw = (state.minute ?? "").trim();
  if (!raw) return "canlı";
  if (raw === "HT") return "İY";      // devre arası
  if (raw === "FT") return "MS";      // maç sonu

  const minute = Number.parseInt(raw, 10);
  const end = Number(state.maxTime);
  if (Number.isFinite(minute) && Number.isFinite(end) && minute > end) {
    // Kaynak, hakem düdüğü ile `finished` bayrağı arasında saymayı
    // sürdürebiliyor; makul olmayan değerleri "90+" olarak kesiyoruz.
    const added = minute - end;
    return added > MAX_ADDED_TIME ? `${end}+` : `${end}+${added}'`;
  }
  return Number.isFinite(minute) ? `${minute}'` : raw;
}

/** "Aspas 14'" — kendi kalesine ve penaltı işaretleriyle. */
function goalLabel(goal) {
  const marks = `${goal.penalty ? " (P)" : ""}${goal.own ? " (KK)" : ""}`;
  return `${esc(goal.name)} ${goal.minute}'${marks}`;
}

function paintNodeEvents(node, events) {
  const { goals, redCards } = events;
  const put = (selector, html) =>
    node.querySelectorAll(selector).forEach((s) => { s.innerHTML = html; });

  put(".goals-h", goals.filter((g) => g.home).map(goalLabel).join(", "));
  put(".goals-a", goals.filter((g) => !g.home).map(goalLabel).join(", "));
  const homeCards = redCards.filter((c) => c.home);
  const awayCards = redCards.filter((c) => !c.home);
  put(".cards-h", redCardBadge(homeCards));
  put(".cards-a", redCardBadge(awayCards));
  return { homeCards, awayCards };
}

async function paintGoals() {
  if (goalsUnavailable || !goalProxy) return;
  const nodes = [...document.querySelectorAll("[data-live]")];
  await Promise.all(nodes.map(async (node) => {
    const state = liveData.get(node.dataset.live);
    if (!state?.matchId) return;
    if (!node.querySelector(".goals-h, .cards-h")) return;

    let events;
    try {
      // Skor anahtarına dakika da eklendi: kırmızı kart skoru değiştirmiyor,
      // yalnızca skora bakılsaydı kart maç boyunca hiç görünmezdi.
      events = await fetchGoals(state.matchId,
        `${state.home}-${state.away}@${state.minute}`);
    } catch { return; }

    const { homeCards, awayCards } = paintNodeEvents(node, events);

    // Kart skoru değiştirmediği için canlı skordan anlaşılmıyor; sayı
    // burada, kartlar çizilirken karşılaştırılıyor. Bir maçı ilk görüşte
    // bildirim çıkmıyor: o an zaten ekranda olan kart "yeni" sayılmamalı.
    const key = node.dataset.live;
    const seenCards = previousCards.get(key);
    const nowCards = `${homeCards.length}-${awayCards.length}`;
    if (seenCards !== undefined && seenCards !== nowCards) {
      const [ph, pa] = seenCards.split("-").map(Number);
      const side = homeCards.length > ph ? "home"
        : awayCards.length > pa ? "away" : null;
      if (side) {
        flashEvent(key, { kind: "kirmizi", side });
        notifyEvents([{ key, kind: "kirmizi", side }]);
      }
    }
    previousCards.set(key, nowCards);
  }));
}

/** Maçı canlı veriyle eşleştiren anahtar. İsimle değil kimlikle eşleşiyor. */
function liveKey(match) {
  const h = match.home?.fm, a = match.away?.fm;
  return h && a ? `${h}|${a}` : null;
}

/** FotMob maçları UTC gününe göre grupluyor; kick-off zaten UTC. */
const fotmobDay = (iso) => iso.slice(0, 10).replaceAll("-", "");

/** Hangi günleri çekmeliyiz: ekrandaki maçların kendi günleri.
    Yalnızca "bugün"ü çekmek gece yarısından sonra devam eden maçları
    kaybettiriyordu — İstanbul günü ilerliyor ama maç hâlâ önceki UTC
    gününde listeleniyor, satır canlı veri bulamayıp başlama saatine
    dönüyordu. */
function liveDays() {
  // Nitelik adı bilerek `data-fmday`: `data-day` tarih şeridi düğmelerinde
  // kullanılıyor ve orada tarih tireli biçimde duruyor. Aynı adı paylaşınca
  // şeridin günleri de çekilmeye çalışılıyor, canlı veri hiç gelmiyordu.
  const today = new Date().toISOString().slice(0, 10).replaceAll("-", "");
  const yesterday = new Date(Date.now() - 86_400_000)
    .toISOString().slice(0, 10).replaceAll("-", "");
  return [today, yesterday];
}

async function fetchLive() {
  const failures = [];
  const rawDays = liveDays();
  const notedDays = rawDays.filter((d) => (extraLiveLeagues.get(d)?.size ?? 0) > 0);
  const days = notedDays.length ? notedDays : [rawDays[0]];
  const fetchDay = async (day) => {
    if (goalProxy) {
      let leagues = [...(extraLiveLeagues.get(day) ?? [])];
      if (!leagues.length) {
        const meta = await getJSON("meta.json").catch(() => null);
        if (meta?.leagues) {
          const hidden = hiddenLeagues();
          leagues = meta.leagues
            .filter((l) => !l.is_national && !hidden.has(l.code))
            .slice(0, 18)
            .map((l) => l.code);
        }
      }
      const leagueQuery = leagues.length
        ? `&leagues=${encodeURIComponent(leagues.join(","))}`
        : "";
      try {
        const proxyResponse = await fetchProxy(`date=${day}${leagueQuery}`);
        if (proxyResponse.ok) return await proxyResponse.json();
        const detail = (await proxyResponse.text()).trim().slice(0, 120);
        failures.push(`Worker ${proxyResponse.status}${detail ? `: ${detail}` : ""}`);
      } catch {
        failures.push("Worker bağlantı hatası");
      }
    }
    try {
      const response = await fetch(LIVE_URL + day, { cache: "no-store" });
      if (response.ok) return await response.json();
      failures.push(`FotMob ${response.status}`);
    } catch {
      failures.push("FotMob bağlantı hatası");
    }
    return null;
  };
  const payloads = await Promise.all(days.map(fetchDay));
  if (payloads.every((p) => !p)) {
    throw new Error(`canlı veri alınamadı: ${[...new Set(failures)].join("; ")}`);
  }
  lastLiveScope = liveScopeSignature();

  const map = new Map();
  for (const payload of payloads.filter(Boolean)) {
  for (const league of payload.leagues ?? []) {
    for (const match of league.matches ?? []) {
      const status = match.status ?? {};
      const started = !!status.started || !!status.ongoing;
      if (!started) continue;
      let homeScore = match.home?.score;
      let awayScore = match.away?.score;
      const found = /^(\d+)\s*-\s*(\d+)$/.exec(
        String(status.scoreStr ?? "").trim(),
      );
      if (found) {
        homeScore ??= Number(found[1]);
        awayScore ??= Number(found[2]);
      }
      const state = {
        matchId: match.id,
        home: homeScore,
        away: awayScore,
        // Bildirim metni icin: sayfada olmayan bir mac icin de ad gerekiyor.
        homeName: match.home?.name,
        awayName: match.away?.name,
        // FotMob dakikayı görünmez yön işaretleri ve kesme işaretiyle
        // gönderiyor ("92‎’‎"); ham sayıyı saklayıp biçimi biz veriyoruz.
        minute: (status.liveTime?.short ?? "")
          .replace(/[‎‏’'’]/g, "").trim(),
        // Devrenin bitiş dakikası: ilk yarıda 45, ikincide 90.
        maxTime: status.liveTime?.maxTime,
        finished: !!status.finished,
        ongoing: !!status.ongoing,
      };
      if (match.home?.id && match.away?.id) {
        map.set(`${match.home.id}|${match.away.id}`, state);
      }
    }
  }
  }
  liveData = map;
}

function applyLive() {
  revealCarry();
  for (const node of document.querySelectorAll("[data-live]")) {
    const state = liveData.get(node.dataset.live);
    const clock = node.querySelector(".clock");
    const home = node.querySelector(".live-h");
    const away = node.querySelector(".live-a");
    if (!state || !clock) continue;

    if (home) home.textContent = state.home ?? "";
    if (away) away.textContent = state.away ?? "";
    node.classList.toggle("is-live", state.ongoing);
    node.classList.toggle("is-done", state.finished);

    if (state.ongoing) {
      clock.innerHTML = `<span class="live-dot"></span>${esc(liveMinute(state))}`;
    } else if (state.finished) {
      clock.textContent = "BİTTİ";
    }
    const cached = state.matchId ? goalCache.get(state.matchId) : null;
    if (cached && node.querySelector(".goals-h, .cards-h")) {
      paintNodeEvents(node, cached.events);
    }
    if (node.classList.contains("match-hero") && !document.querySelector("body > .goal-flash.is-fullscreen")) {
      const names = [...node.querySelectorAll(".hero-team .team-name")].map((el) => el.textContent.trim());
      if (names.length === 2) {
        if (state.ongoing && state.home != null && state.away != null) {
          setPageTitle(`${state.home}-${state.away} · ${names[0]} - ${names[1]} (${liveMinute(state)})`);
        } else {
          setPageTitle(`${names[0]} - ${names[1]}`);
        }
      }
    }
  }
  // Sınıflar tazelendi; sekme sayaçları ve gizleme ona göre yeniden kurulur.
  applyDayFilter();
}

/** Önceki günden devam eden maçlardan yalnızca gerçekten oynananları açar. */
function revealCarry() {
  const section = document.querySelector(".carry");
  if (!section) return;
  let visible = 0;
  for (const row of section.querySelectorAll("[data-live]")) {
    const state = liveData.get(row.dataset.live);
    const live = !!state?.ongoing;
    row.hidden = !live;
    if (live) visible += 1;
  }
  section.hidden = visible === 0;
}

/** Biten maçların imzası. Değiştiğinde puan durumu ve sonuçlar yeniden
    çizilmeli, yoksa canlı tamamlama ilk yüklemede boş kalıyor. */
function finishedSignature() {
  return [...liveData.entries()]
    .filter(([, s]) => s.finished)
    .map(([k, s]) => `${k}:${s.home}-${s.away}`)
    .sort().join("|");
}

// Boş dize ile başlıyor, null ile değil: ilk çizim canlı veri gelmeden
// yapıldığı için ilk yoklamanın da yeniden çizimi tetiklemesi gerekiyor.
// null olsaydı puan durumu ilk yüklemede tamamlanmadan kalıyordu.
let lastFinishedSig = "";

async function refreshLive(force = false) {
  if (document.hidden && !force) return false;
  try {
    await fetchLive();
    liveFetchFailed = false;
    const events = detectEvents();
    applyLive();
    events.filter((e) => FLASH_TEXT[e.kind]).forEach((e) => flashEvent(e.key, e));
    notifyEvents(events);
    await paintGoals();
    retimeLive();
    // Açık bir maç sayfası varsa akış ve istatistikler de tazelensin;
    // yalnızca skorun güncellenmesi yetmiyor.
    fillMatchDetail();

    const sig = finishedSignature();
    const changed = sig !== lastFinishedSig;
    lastFinishedSig = sig;
    if (changed) {
      // Yalnızca tabloyu etkileyen görünümlerde; maç listesi zaten
      // applyLive() ile yerinde güncelleniyor.
      const parts = location.hash.replace(/^#\/?/, "").split("/").filter(Boolean);
      // Maç listeleri de etkileniyor: biten maç tahmin satırından sonuç
      // satırına dönüyor. Maç sayfası hariç — orada skor zaten applyLive()
      // ile yerinde güncelleniyor, yeniden çizmek akışı boşuna yeniden
      // yükletirdi.
      const affected = parts[0] !== "mac" && parts[0] !== "model";
      if (affected) await route();
    }
    return true;
  } catch (error) {
    if (!liveFetchFailed) console.warn("Canlı veri alınamadı:", error);
    liveFetchFailed = true;
    return false;
  }
}

/** Canlı maç varken daha sık, yokken daha seyrek yoklama. */
function retimeLive() {
  const anyLive = [...liveData.values()].some((s) => s.ongoing);
  const wanted = anyLive ? LIVE_ACTIVE : LIVE_IDLE;
  if (wanted === liveInterval) return;
  liveInterval = wanted;
  clearInterval(liveTimer);
  liveTimer = setInterval(refreshLive, wanted);
}

function startLive() {
  if (liveTimer) return liveStartupPromise ?? Promise.resolve(false);
  liveInterval = LIVE_IDLE;
  liveTimer = setInterval(refreshLive, liveInterval);
  const check = refreshLive(true);
  liveStartupPromise = Promise.race([
    check,
    new Promise((resolve) => setTimeout(() => resolve(false), 12_000)),
  ]);
  return liveStartupPromise;
}

let liveStartupPromise = null;
let bootProgressTimer = null;
let bootHideTimer1 = null;
let bootHideTimer2 = null;
let bootSafetyTimer = null;
let bootProgressLabel = "Canlı maçlar bekleniyor…";

function showBootLoader(label = "Yükleniyor…") {
  const loader = el("boot-loader");
  if (!loader) return;
  clearTimeout(bootHideTimer1);
  clearTimeout(bootHideTimer2);
  clearTimeout(bootSafetyTimer);
  stopBootProgress();
  delete loader.dataset.finishing;
  loader.classList.remove("is-done");
  loader.hidden = false;
  document.documentElement.classList.add("boot-loading");
  loader.dataset.progress = "0";
  setBootProgress(15, label);
  startBootProgress(label);
  bootSafetyTimer = setTimeout(() => {
    finishBootLoader("Yükleme süresi aşıldı; sayfa açılıyor");
  }, 5_500);
}

function startBootProgress(label) {
  const loader = el("boot-loader");
  if (label) bootProgressLabel = label;
  if (!loader || loader.hidden || loader.classList.contains("is-done")
      || loader.dataset.finishing === "1") return;
  clearInterval(bootProgressTimer);
  bootProgressTimer = setInterval(() => {
    const current = Number(loader.dataset.progress) || 0;
    if (loader.hidden || loader.classList.contains("is-done")
        || loader.dataset.finishing === "1" || current >= 96) {
      clearInterval(bootProgressTimer);
      bootProgressTimer = null;
      return;
    }
    setBootProgress(Math.min(96, current + 1), bootProgressLabel);
  }, 300);
}

function stopBootProgress() {
  if (bootProgressTimer) clearInterval(bootProgressTimer);
  bootProgressTimer = null;
}

function setBootProgress(percent, label) {
  const loader = el("boot-loader");
  if (!loader || loader.hidden || loader.classList.contains("is-done")
      || loader.dataset.finishing === "1") return;
  const previous = Number(loader.dataset.progress) || 0;
  const progress = Math.max(previous, Math.min(100, percent));
  loader.dataset.progress = String(progress);
  const bar = el("boot-progress-fill");
  const text = el("boot-progress-text");
  const progressbar = loader.querySelector('[role="progressbar"]');
  if (bar) bar.style.width = `${progress}%`;
  if (text) text.textContent = `${progress}%`;
  if (progressbar) progressbar.setAttribute("aria-valuenow", String(progress));
  const status = el("boot-loader-label");
  if (status) status.textContent = label;
}

function finishBootLoader(label) {
  const loader = el("boot-loader");
  if (!loader || loader.hidden || loader.classList.contains("is-done")
      || loader.dataset.finishing === "1") return;
  clearTimeout(bootSafetyTimer);
  stopBootProgress();
  setBootProgress(100, label);
  loader.dataset.finishing = "1";
  bootHideTimer1 = setTimeout(() => {
    loader.classList.add("is-done");
    bootHideTimer2 = setTimeout(() => {
      loader.hidden = true;
      document.documentElement.classList.remove("boot-loading");
    }, 300);
  }, 320);
}

/* Başlama bildirimi canlı yoklamadan ayrı: canlı yoklama yalnızca ekranda
   maç varken çalışıyor, oysa "maçın başlıyor" bildirimi hangi sayfada
   olursan ol gelmeli. Bildirim kapalıysa ya da favori yoksa hiçbir şey
   yapmıyor, yani boşa maliyet çıkarmıyor. */
setInterval(checkStartingSoon, 60_000);
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) checkStartingSoon();
});

// Sekme arka plandayken boşuna istek atma.
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) refreshLive();
});

// ─── Tema ──────────────────────────────────────────────────────────────────

const THEMES = ["auto", "light", "dark"];

function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  try { localStorage.setItem("ballinc-theme", theme); } catch { /* özel pencere */ }
}

(function initTheme() {
  let stored = "auto";
  try { stored = localStorage.getItem("ballinc-theme") ?? "auto"; } catch { /* yok say */ }
  applyTheme(THEMES.includes(stored) ? stored : "auto");

  el("theme-toggle").addEventListener("click", () => {
    const next = THEMES[(THEMES.indexOf(document.documentElement.dataset.theme) + 1) % THEMES.length];
    applyTheme(next);
  });
})();

// ─── Bildirimler ───────────────────────────────────────────────────────────

/* Yalnızca favori takımların maçları için. Altı ligin bütün gollerini
   bildirmek siteyi kullanılmaz yapardı; favori zaten "beni bu ilgilendiriyor"
   demenin yolu.

   Sunucu yok, dolayısıyla gerçek push da yok: bildirim ancak site bir sekmede
   açıkken çıkıyor. Kapalıyken bildirim göndermek servis çalışanı ve push
   sunucusu gerektirirdi — bu sitenin tamamen statik olması pahasına. */

const NOTIFY_KEY = "ballinc-notify";

function notifyOn() {
  try { return localStorage.getItem(NOTIFY_KEY) === "1"; } catch { return false; }
}

function setNotifyOn(on) {
  try { localStorage.setItem(NOTIFY_KEY, on ? "1" : "0"); } catch { /* özel pencere */ }
  syncNotifyButton();
}

function syncNotifyButton() {
  const btn = document.getElementById("notify-toggle");
  if (!btn) return;
  const on = notifyOn() && window.Notification?.permission === "granted";
  btn.classList.toggle("on", on);
  btn.setAttribute("aria-pressed", on ? "true" : "false");
  btn.setAttribute("title", on
    ? "Favori takım bildirimleri açık"
    : "Favori takım bildirimleri kapalı");
}

/** Kısa bilgi çubuğu. Bildirim izni gibi sessizce başarısız olabilen
    işlemlerde kullanıcı ne olduğunu görebilmeli. */
function toast(message) {
  document.querySelector(".toast")?.remove();
  const node = document.createElement("div");
  node.className = "toast";
  node.setAttribute("role", "status");
  node.textContent = message;
  document.body.appendChild(node);
  setTimeout(() => node.remove(), 4200);
}

async function toggleNotify() {
  if (!("Notification" in window)) {
    toast("Tarayıcın bildirimleri desteklemiyor.");
    return;
  }
  if (notifyOn()) { setNotifyOn(false); toast("Bildirimler kapatıldı."); return; }

  let permission = Notification.permission;
  // İzin isteği kullanıcı hareketi gerektiriyor; bu yüzden burada, tıklamada.
  if (permission === "default") permission = await Notification.requestPermission();
  if (permission !== "granted") {
    toast("Bildirim izni verilmedi. Tarayıcı ayarlarından açabilirsin.");
    syncNotifyButton();
    return;
  }
  setNotifyOn(true);
  checkStartingSoon();
  const count = favourites().size;
  toast(count
    ? `Bildirimler açık · ${count} favori takım`
    : "Bildirimler açık. Henüz favori takımın yok — aramadan yıldıza dokun.");
}

/** FotMob kimliği → bizim takım kimliğimiz. Canlı veri FotMob kimliğiyle
    geliyor, favoriler bizim kimliğimizle saklanıyor. */
let fmIndex = null;
async function fmToTeam() {
  if (fmIndex) return fmIndex;
  fmIndex = new Map();
  for (const t of await loadTeams()) if (t.fm) fmIndex.set(String(t.fm), t.id);
  return fmIndex;
}

const NOTIFY_TEXT = {
  gol: (h, a, hg, ag) => [`⚽ ${h} ${hg} - ${ag} ${a}`, "Gol!"],
  iptal: (h, a, hg, ag) => [`${h} ${hg} - ${ag} ${a}`, "VAR: gol iptal edildi"],
  kirmizi: (h, a, hg, ag) => [`${h} ${hg} - ${ag} ${a}`, "Kırmızı kart"],
  bitti: (h, a, hg, ag) => [`Maç sonu · ${h} ${hg} - ${ag} ${a}`, ""],
};

/* Maç başlangıcı bildirimi. Diğer bildirimler canlı olaylardan tetikleniyor
   (skor değişimi, kart); bu farklı bir tetikleyici: fikstürdeki başlama
   saatine bakıyor.

   Bir maç için bir kez bildiriliyor. Kayıt localStorage'da çünkü sayfa
   yenilenince tekrar bildirmemeli; eski kayıtlar temizleniyor ki liste
   sınırsız büyümesin. */
const START_ALERT_MIN = 15;
const STARTED_KEY = "ballinc-notified-start";

function notifiedStarts() {
  try { return JSON.parse(localStorage.getItem(STARTED_KEY) || "{}"); }
  catch { return {}; }
}

function markStartNotified(id) {
  const now = Date.now();
  const kept = Object.fromEntries(
    Object.entries(notifiedStarts())
      .filter(([, at]) => now - at < 24 * 3600 * 1000));
  kept[id] = now;
  try { localStorage.setItem(STARTED_KEY, JSON.stringify(kept)); }
  catch { /* özel pencere */ }
}

async function checkStartingSoon() {
  if (!notifyOn() || window.Notification?.permission !== "granted") return;
  const favs = favourites();
  if (!favs.size) return;

  const meta = await getJSON("meta.json");
  const seen = notifiedStarts();
  const now = Date.now();

  for (const lg of meta.leagues) {
    if (!lg.upcoming) continue;
    let data;
    try { data = await getJSON(`${lg.code}.json`); } catch { continue; }
    for (const m of data.matches ?? []) {
      if (seen[m.id]) continue;
      if (!favs.has(m.home?.id) && !favs.has(m.away?.id)) continue;
      const mins = (new Date(m.kickoff).getTime() - now) / 60000;
      if (mins <= 0 || mins > START_ALERT_MIN) continue;
      markStartNotified(m.id);
      try {
        new Notification(`${m.home.name} - ${m.away.name}`, {
          body: `${Math.round(mins)} dakika sonra başlıyor · ${esc(lg.name)}`,
          tag: `start-${m.id}`, icon: "assets/logo.png",
        });
      } catch { /* bazı tarayıcılar yalnızca servis çalışanından izin veriyor */ }
    }
  }
}

async function notifyEvents(events) {
  if (!events.length || !notifyOn()) return;
  if (window.Notification?.permission !== "granted") return;

  const favs = favourites();
  if (!favs.size) return;
  const index = await fmToTeam();

  for (const event of events) {
    const state = liveData.get(event.key);
    if (!state) continue;
    const mine = event.key.split("|").some((fm) => favs.has(index.get(fm)));
    if (!mine) continue;

    const build = NOTIFY_TEXT[event.kind];
    if (!build) continue;
    const [title, body] = build(state.homeName ?? "Ev", state.awayName ?? "Deplasman",
                                state.home ?? 0, state.away ?? 0);
    try {
      // tag maç başına: aynı maçın yeni bildirimi eskisinin yerini alıyor,
      // bildirim merkezi tek maçtan on tane bildirimle dolmuyor.
      new Notification(title, { body, tag: event.key, icon: "assets/logo.png" });
    } catch { /* bazı tarayıcılar yalnızca servis çalışanından izin veriyor */ }
  }
}

// ─── Takım arama ve favoriler ──────────────────────────────────────────────

/* Favoriler localStorage'da: sunucu yok, kullanıcı hesabı yok. Favori takımın
   maçı, maç günü listenin en üstüne sabitleniyor. */

function favourites() {
  try { return new Set(JSON.parse(localStorage.getItem("ballinc-fav") || "[]")); }
  catch { return new Set(); }
}

/* Maç favorileri takım favorilerinden ayrı tutuluyor: "Galatasaray'ı takip
   ediyorum" ile "bu maçı izleyeceğim" farklı istekler ve aynı listeye
   konsalar biri diğerini temizlerken silinirdi. */
/* Lig favorileri: hangi liglerin GÖRÜNECEĞİ ayrı bir şey (lig filtresi),
   burada seçilen hangilerinin ÖNCE geleceği. İkisi ayrı istek olduğu için
   ayrı anahtarlarda duruyor. */
function favLeagues() {
  try { return new Set(JSON.parse(localStorage.getItem("ballinc-fav-league") || "[]")); }
  catch { return new Set(); }
}

function toggleFavLeague(code) {
  const set = favLeagues();
  if (set.has(code)) set.delete(code); else set.add(code);
  try { localStorage.setItem("ballinc-fav-league", JSON.stringify([...set])); }
  catch { /* özel pencere */ }
  return set;
}

function leagueStar(code) {
  const on = favLeagues().has(code);
  return `<button class="star league-star${on ? " on" : ""}" type="button"
          data-favleague="${esc(code)}" aria-pressed="${on}"
          aria-label="${on ? "Ligi favorilerden çıkar" : "Ligi favorilere ekle"}"
          title="${on ? "Favorilerden çıkar" : "Favorilere ekle"}">★</button>`;
}

function favMatches() {
  try { return new Set(JSON.parse(localStorage.getItem("ballinc-fav-match") || "[]")); }
  catch { return new Set(); }
}

function toggleFavMatch(id) {
  const set = favMatches();
  if (set.has(id)) set.delete(id); else set.add(id);
  try { localStorage.setItem("ballinc-fav-match", JSON.stringify([...set])); }
  catch { /* özel pencere */ }
  return set;
}

function setFavourites(set) {
  try { localStorage.setItem("ballinc-fav", JSON.stringify([...set])); }
  catch { /* özel pencere */ }
}

function toggleFavourite(id) {
  const set = favourites();
  if (set.has(id)) set.delete(id); else set.add(id);
  setFavourites(set);
  return set;
}

/** Türkçe arama: aksan ve büyük/küçük harf farkı aranan sonucu kaçırmasın
    ("besiktas" da "Beşiktaş"ı bulsun). */
function foldTr(text) {
  return String(text)
    .toLocaleLowerCase("tr")
    .normalize("NFD").replace(/[̀-ͯ]/g, "")
    .replace(/ı/g, "i").replace(/ş/g, "s").replace(/ğ/g, "g")
    .replace(/ü/g, "u").replace(/ö/g, "o").replace(/ç/g, "c");
}

let teamIndex = null;

async function loadTeams() {
  if (teamIndex) return teamIndex;
  const data = await getJSON("teams.json");
  teamIndex = data.teams ?? [];
  return teamIndex;
}

let searchFilter = "all"; // "all" | "clubs" | "national" | "leagues"

function syncSearchFilterUI() {
  const bar = el("search-filters");
  if (!bar) return;
  for (const btn of bar.querySelectorAll("[data-sf]")) {
    const on = btn.dataset.sf === searchFilter;
    btn.classList.toggle("on", on);
    btn.setAttribute("aria-pressed", String(on));
  }
}

async function renderSearch(query = "") {
  const teams = await loadTeams();
  const meta = await getJSON("meta.json");
  const leagueByCode = Object.fromEntries(meta.leagues.map((l) => [l.code, l]));
  const favs = favourites();
  const needle = foldTr(query.trim());
  syncSearchFilterUI();

  const isNationalTeam = (t) =>
    t.id.startsWith("nt") || Boolean(leagueByCode[t.league]?.is_national);

  const rankText = (primary, alts = "") => {
    const p = foldTr(primary);
    if (p === needle) return 0;
    if (p.startsWith(needle)) return 1;
    if (p.split(/\s+/).some((w) => w.startsWith(needle))) return 2;
    if (p.includes(needle)) return 3;
    const a = foldTr(alts);
    if (a && a.startsWith(needle)) return 4;
    if (a && a.includes(needle)) return 5;
    return -1;
  };

  const rows = [];

  // Lig araması ("all" veya "leagues" sekmesinde)
  if (searchFilter === "leagues" || (searchFilter === "all" && needle)) {
    const matchedLeagues = needle
      ? meta.leagues
          .map((l) => ({ l, r: rankText(l.name, l.code) }))
          .filter((x) => x.r >= 0)
          .sort((a, b) => a.r - b.r || (a.l.tier ?? 0) - (b.l.tier ?? 0))
          .map((x) => x.l)
      : meta.leagues;
    const limit = searchFilter === "leagues" ? 40 : 4;
    for (const l of matchedLeagues.slice(0, limit)) {
      rows.push(`
        <div class="search-row">
          <a class="search-team" href="#/lig/${encodeURIComponent(l.code)}">
            <span class="search-lg-ico">${leagueLogo(l.code)}</span>
            <span>${esc(l.name)}</span>
            <span class="search-league">${l.is_national ? "Milli Turnuva" : "Lig"}</span>
          </a>
        </div>`);
    }
  }

  // Kulüp / Milli Takım araması
  if (searchFilter !== "leagues") {
    let pool = teams;
    if (searchFilter === "clubs") pool = teams.filter((t) => !isNationalTeam(t));
    else if (searchFilter === "national") pool = teams.filter(isNationalTeam);

    let list;
    if (needle) {
      list = pool
        .map((t) => ({
          t,
          r: rankText(t.name, [].concat(t.alt ?? []).join(" ")),
        }))
        .filter((x) => x.r >= 0)
        .sort((a, b) => a.r - b.r || a.t.name.localeCompare(b.t.name, "tr"))
        .map((x) => x.t);
    } else {
      list = pool.filter((t) => favs.has(t.id));
    }

    for (const t of list.slice(0, 40)) {
      const lgName = leagueByCode[t.league]?.name ?? t.league;
      rows.push(`
        <div class="search-row">
          <a class="search-team" href="#/takim/${encodeURIComponent(t.id)}">
            ${crest(t.id)}<span>${esc(t.name)}</span>
            <span class="search-league">${esc(lgName)}</span>
          </a>
          <button class="star" type="button" data-fav="${esc(t.id)}"
                  aria-pressed="${favs.has(t.id)}"
                  aria-label="${favs.has(t.id) ? "Favorilerden çıkar" : "Favorilere ekle"}">★</button>
        </div>`);
    }
  }

  const box = el("search-results");
  if (!rows.length) {
    box.innerHTML = `<p class="search-empty">${needle
      ? "Sonuç bulunamadı."
      : "Henüz favori takımın yok. Aramaya başla veya yukarıdan kategori seç."}</p>`;
    return;
  }

  box.innerHTML = rows.join("");
}

function setSearch(open) {
  el("search").hidden = !open;
  el("search-scrim").hidden = !open;
  el("search-btn").setAttribute("aria-expanded", String(open));
  document.body.classList.toggle("search-open", open);
  if (open) {
    renderSearch(el("search-input").value);
    el("search-input").focus();
  }
}

el("search-btn").addEventListener("click", () => setSearch(el("search").hidden));
el("coupon-nav-btn")?.addEventListener("click", openCouponModal);
el("notify-toggle").addEventListener("click", toggleNotify);
syncNotifyButton();
el("sound-toggle")?.addEventListener("click", toggleSound);
el("motion-toggle")?.addEventListener("click", toggleMotion);
el("slip-fab")?.addEventListener("click", openSlipModal);
el("search-close").addEventListener("click", () => setSearch(false));
el("search-scrim").addEventListener("click", () => setSearch(false));
el("search-input").addEventListener("input", (e) => renderSearch(e.target.value));
el("search").addEventListener("click", (event) => {
  const sf = event.target.closest("[data-sf]");
  if (sf) {
    searchFilter = sf.dataset.sf;
    renderSearch(el("search-input").value);
    el("search-input").focus();
    return;
  }
  const star = event.target.closest("[data-fav]");
  if (star) {
    toggleFavourite(star.dataset.fav);
    renderSearch(el("search-input").value);
    route();          // favori listesi değişti, sabitlenen maçlar yenilensin
    return;
  }
  if (event.target.closest(".search-team")) setSearch(false);
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !el("search").hidden) setSearch(false);
});

// ─── Mobil çekmece ─────────────────────────────────────────────────────────

function setDrawer(open) {
  const drawer = el("drawer");
  drawer.hidden = !open;
  el("scrim").hidden = !open;
  el("menu-btn").setAttribute("aria-expanded", String(open));
  // Çekmece açıkken arka planın kaymasını engelle.
  document.body.style.overflow = open ? "hidden" : "";
  // Menü gizlenirken kaydırma konumu üzerinde kalıyor; içerik yeniden
  // çizilse bile eleman aynı olduğu için ikinci açılışta aşağıda
  // başlıyordu. Her açılışta en üstten.
  if (open) drawer.scrollTop = 0;
}

el("menu-btn").addEventListener("click", () => setDrawer(el("drawer").hidden));
/* "Diğer ligler" paneli üst çubuğun altından iniyor. Sol menü de aynı
   yarışmaları taşıyor ama o mobil için; geniş ekranda yandan açılan bir
   çekmece yerine üstten inen panel daha yerinde. */
function setMorePanel(open) {
  const panel = el("more-panel");
  const scrim = el("more-scrim");
  panel.hidden = !open;
  scrim.hidden = !open;
  document.querySelector("[data-more]")?.setAttribute("aria-expanded", String(open));
  if (open) panel.scrollTop = 0;
}

document.addEventListener("click", (e) => {
  if (e.target.closest("[data-more]")) {
    setMorePanel(el("more-panel").hidden);
    return;
  }
  // Panelin içindeki bir yarışmaya gidilince kapanıyor; dışarı tıklamak da
  // kapatıyor.
  if (e.target.closest("#more-panel a") || !e.target.closest("#more-panel")) {
    if (!el("more-panel").hidden) setMorePanel(false);
  }
});

document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !el("more-panel").hidden) setMorePanel(false);
});
el("drawer-close").addEventListener("click", () => setDrawer(false));
el("scrim").addEventListener("click", () => setDrawer(false));
el("drawer").addEventListener("click", (e) => {
  if (e.target.closest(".drawer-item")) setDrawer(false);
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !el("drawer").hidden) setDrawer(false);
  if (e.key === "Escape" && document.querySelector(".slip-modal")) closeSlipModal();
});

// ─── Canlı Maç Ses Efektleri (Web Audio API) ──────────────────────────────

const SOUND_KEY = "ballinc_sound";
let audioCtx = null;

function isSoundEnabled() {
  return localStorage.getItem(SOUND_KEY) !== "0";
}

function syncSoundButton() {
  const btn = el("sound-toggle");
  if (!btn) return;
  const on = isSoundEnabled();
  btn.classList.toggle("on", on);
  btn.setAttribute("aria-pressed", String(on));
  btn.title = on ? "Canlı ses efektleri açık (kapatmak için dokun)" : "Canlı gol ve kart seslerini aç";
}

function getAudioContext() {
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!Ctx) return null;
  if (!audioCtx) audioCtx = new Ctx();
  if (audioCtx.state === "suspended") audioCtx.resume().catch(() => {});
  return audioCtx;
}

const customSoundUrls = {
  gol: "assets/sounds/gol.mp3",
  iptal: "assets/sounds/iptal.mp3",
  kirmizi: "assets/sounds/kirmizi.mp3",
};
const customSoundAvailable = new Map();

function playCustomSoundFile(kind) {
  const url = customSoundUrls[kind];
  if (!url || customSoundAvailable.get(kind) === false) return false;
  try {
    const audio = new Audio(url);
    audio.volume = 0.85;
    const p = audio.play();
    if (p && typeof p.catch === "function") {
      p.catch(() => {
        customSoundAvailable.set(kind, false);
        playSynthSound(kind);
      });
    }
    return true;
  } catch {
    customSoundAvailable.set(kind, false);
    return false;
  }
}

function playEventSound(kind = "gol") {
  if (customSoundUrls[kind] && customSoundAvailable.get(kind) !== false) {
    if (playCustomSoundFile(kind)) return;
  }
  playSynthSound(kind);
}

function playSynthSound(kind = "gol") {
  const ctx = getAudioContext();
  if (!ctx) return;
  const now = ctx.currentTime;

  const tone = (freq, start, dur, { type = "triangle", gain = 0.14, freqEnd = null, filterHz = null } = {}) => {
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, start);
    if (freqEnd) osc.frequency.exponentialRampToValueAtTime(freqEnd, start + dur);
    g.gain.setValueAtTime(0.0001, start);
    g.gain.linearRampToValueAtTime(gain, start + 0.018);
    g.gain.exponentialRampToValueAtTime(0.0001, start + dur);
    if (filterHz) {
      const f = ctx.createBiquadFilter();
      f.type = "lowpass";
      f.frequency.setValueAtTime(filterHz, start);
      osc.connect(f);
      f.connect(g);
    } else {
      osc.connect(g);
    }
    g.connect(ctx.destination);
    osc.start(start);
    osc.stop(start + dur + 0.03);
  };

  const makeNoise = (dur) => {
    const len = Math.max(1, Math.floor(ctx.sampleRate * dur));
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const ch = buf.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) {
      const w = Math.random() * 2 - 1;
      last = (last + 0.06 * w) / 1.06;
      ch[i] = last * 2.8 + w * 0.25;
    }
    const src = ctx.createBufferSource();
    src.buffer = buf;
    return src;
  };

  // Gerçekçi hakem düdüğü: çift frekans + 34Hz bilye titremesi (trill) + nefes havası
  const whistle = (start, dur, { pitch = 2760, gain = 0.13 } = {}) => {
    const master = ctx.createGain();
    master.gain.setValueAtTime(0.0001, start);
    master.gain.linearRampToValueAtTime(gain, start + 0.022);
    master.gain.setValueAtTime(gain * 0.92, start + Math.max(0.04, dur - 0.045));
    master.gain.exponentialRampToValueAtTime(0.0001, start + dur);
    master.connect(ctx.destination);

    const o1 = ctx.createOscillator();
    const o2 = ctx.createOscillator();
    o1.type = "sine";
    o2.type = "sine";
    o1.frequency.setValueAtTime(pitch, start);
    o2.frequency.setValueAtTime(pitch * 1.055, start);

    // Bilye titremesi (LFO)
    const lfo = ctx.createOscillator();
    const lfoFreqGain = ctx.createGain();
    lfo.frequency.setValueAtTime(34, start);
    lfoFreqGain.gain.setValueAtTime(85, start);
    lfo.connect(lfoFreqGain);
    lfoFreqGain.connect(o1.frequency);
    lfoFreqGain.connect(o2.frequency);

    const g1 = ctx.createGain(); g1.gain.value = 0.65;
    const g2 = ctx.createGain(); g2.gain.value = 0.35;
    o1.connect(g1); g1.connect(master);
    o2.connect(g2); g2.connect(master);

    // Nefes hava sesi
    const air = makeNoise(dur + 0.05);
    const bp = ctx.createBiquadFilter();
    bp.type = "bandpass";
    bp.frequency.setValueAtTime(pitch * 1.1, start);
    bp.Q.value = 3.2;
    const airGain = ctx.createGain();
    airGain.gain.value = 0.22;
    air.connect(bp); bp.connect(airGain); airGain.connect(master);

    o1.start(start); o2.start(start); lfo.start(start); air.start(start);
    o1.stop(start + dur + 0.02); o2.stop(start + dur + 0.02);
    lfo.stop(start + dur + 0.02); air.stop(start + dur + 0.02);
  };

  // Stadyum tribün uğultusu / tezahürat dalgası
  const crowdRoar = (start, dur, { peak = 0.2, bright = 1050 } = {}) => {
    const src = makeNoise(dur + 0.1);
    const bp = ctx.createBiquadFilter();
    bp.type = "bandpass";
    bp.frequency.setValueAtTime(360, start);
    bp.frequency.exponentialRampToValueAtTime(bright, start + dur * 0.32);
    bp.frequency.exponentialRampToValueAtTime(520, start + dur);
    bp.Q.value = 0.9;

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, start);
    g.gain.linearRampToValueAtTime(peak, start + dur * 0.22);
    g.gain.setValueAtTime(peak * 0.82, start + dur * 0.58);
    g.gain.exponentialRampToValueAtTime(0.0001, start + dur);

    src.connect(bp); bp.connect(g); g.connect(ctx.destination);
    src.start(start);
    src.stop(start + dur + 0.05);
  };

  if (kind === "gol") {
    // İnönü / Vodafone Park tarzı gerçekçi stadyum gol patlaması:
    // 1) Topun ağlara çarpma darbesi (net swish + punch)
    tone(145, now, 0.14, { type: "sine", gain: 0.24, freqEnd: 48 });
    const net = makeNoise(0.22);
    const netHp = ctx.createBiquadFilter();
    netHp.type = "bandpass";
    netHp.frequency.setValueAtTime(2400, now);
    netHp.Q.value = 1.4;
    const netG = ctx.createGain();
    netG.gain.setValueAtTime(0.0001, now);
    netG.gain.linearRampToValueAtTime(0.16, now + 0.02);
    netG.gain.exponentialRampToValueAtTime(0.0001, now + 0.18);
    net.connect(netHp); netHp.connect(netG); netG.connect(ctx.destination);
    net.start(now); net.stop(now + 0.22);

    // 2) 40.000 kişilik tribün yer sarsıntısı (sub-bass stadyum uğultusu)
    const sub = makeNoise(2.6);
    const subLp = ctx.createBiquadFilter();
    subLp.type = "lowpass";
    subLp.frequency.setValueAtTime(160, now + 0.04);
    subLp.frequency.linearRampToValueAtTime(240, now + 0.35);
    subLp.frequency.exponentialRampToValueAtTime(110, now + 2.5);
    const subG = ctx.createGain();
    subG.gain.setValueAtTime(0.0001, now + 0.03);
    subG.gain.linearRampToValueAtTime(0.32, now + 0.22);
    subG.gain.setValueAtTime(0.26, now + 1.15);
    subG.gain.exponentialRampToValueAtTime(0.0001, now + 2.55);
    sub.connect(subLp); subLp.connect(subG); subG.connect(ctx.destination);
    sub.start(now + 0.03); sub.stop(now + 2.62);

    // 3) Ana tribün "GOOOOL!" patlaması (iki katmanlı geniş formant dalgası)
    crowdRoar(now + 0.04, 2.5, { peak: 0.34, bright: 1180 });
    crowdRoar(now + 0.14, 2.2, { peak: 0.22, bright: 2150 });
  } else if (kind === "iptal") {
    // TV VAR sinyal tonu + kısa hakem düdüğü + iptal iniş tonu
    tone(880, now, 0.13, { type: "sine", gain: 0.1 });
    tone(659.25, now + 0.12, 0.16, { type: "sine", gain: 0.1 });
    whistle(now + 0.24, 0.19, { pitch: 2580, gain: 0.11 });
    tone(329.63, now + 0.44, 0.34, { type: "triangle", gain: 0.11, freqEnd: 233.08 });
  } else if (kind === "kirmizi") {
    // Kırmızı kart: kısa uyarı düdüğü + uzun keskin hakem düdüğü + gergin tribün uğultusu
    whistle(now, 0.16, { pitch: 2840, gain: 0.13 });
    whistle(now + 0.22, 0.52, { pitch: 2740, gain: 0.15 });
    crowdRoar(now + 0.18, 0.9, { peak: 0.12, bright: 680 });
  } else if (kind === "confirm") {
    whistle(now, 0.12, { pitch: 2780, gain: 0.08 });
  }
}

function toggleSound() {
  const next = !isSoundEnabled();
  localStorage.setItem(SOUND_KEY, next ? "1" : "0");
  syncSoundButton();
  if (next) {
    playEventSound("confirm");
    toast("Canlı gol, VAR ve kırmızı kart sesleri açıldı");
  } else {
    toast("Canlı ses efektleri kapatıldı");
  }
}

// ─── Kişisel Kupon Sepeti (localStorage) ──────────────────────────────────

const SLIP_KEY = "ballinc_slip";
const SLIP_MAX = 15;

function loadSlip() {
  try {
    const raw = JSON.parse(localStorage.getItem(SLIP_KEY) || "[]");
    return Array.isArray(raw) ? raw : [];
  } catch {
    return [];
  }
}

function saveSlip(items) {
  localStorage.setItem(SLIP_KEY, JSON.stringify(items.slice(0, SLIP_MAX)));
  syncSlipUI();
}

function syncSlipUI() {
  const slip = loadSlip();
  const fab = el("slip-fab");
  if (fab) {
    fab.hidden = slip.length === 0;
    const cnt = fab.querySelector(".slip-fab-count");
    if (cnt) cnt.textContent = String(slip.length);
  }
  const byMatch = new Map(slip.map((s) => [s.matchId, s.marketKey]));
  document.querySelectorAll("[data-slip-pick]").forEach((btn) => {
    const mid = btn.dataset.slipMatch;
    const mk = btn.dataset.slipKey;
    const on = byMatch.get(mid) === mk;
    btn.classList.toggle("on", on);
    btn.setAttribute("aria-pressed", String(on));
  });
  const drawerBtn = document.querySelector("[data-slip-drawer-toggle]");
  const bar = document.querySelector("[data-slip-bar]");
  if (drawerBtn && bar) {
    const firstPick = bar.querySelector("[data-slip-pick]");
    const mid = firstPick?.dataset.slipMatch;
    const active = mid ? byMatch.has(mid) : false;
    drawerBtn.classList.toggle("on", active);
    const lbl = drawerBtn.querySelector("span:last-child");
    if (lbl) lbl.textContent = active ? "Kuponda ✓" : "Kupona ekle";
  }
}

function toggleSlipPick(pick) {
  if (!pick?.matchId || !pick?.marketKey) return;
  const slip = loadSlip();
  const idx = slip.findIndex((s) => s.matchId === pick.matchId);
  if (idx >= 0 && slip[idx].marketKey === pick.marketKey) {
    slip.splice(idx, 1);
    saveSlip(slip);
    toast("Seçim kupon sepetinden çıkarıldı");
    return;
  }
  if (idx >= 0) {
    slip[idx] = pick;
    saveSlip(slip);
    toast(`Kupon güncellendi: ${pick.marketLabel}`);
    return;
  }
  if (slip.length >= SLIP_MAX) {
    toast(`Sepete en fazla ${SLIP_MAX} maç eklenebilir`);
    return;
  }
  slip.push(pick);
  saveSlip(slip);
  toast(`Kupona eklendi: ${pick.homeName} - ${pick.awayName} (${pick.marketLabel})`);
}

function removeSlipPick(matchId) {
  const slip = loadSlip().filter((s) => s.matchId !== matchId);
  saveSlip(slip);
  if (document.querySelector(".slip-modal")) {
    if (!slip.length) closeSlipModal();
    else renderSlipModalBody();
  }
}

function clearSlip() {
  saveSlip([]);
  closeSlipModal();
  toast("Kupon sepeti temizlendi");
}

function closeSlipModal() {
  if (document.querySelector(".slip-modal")) {
    el("filter-host").innerHTML = "";
  }
}

function slipQuickHTML(match, cm) {
  if (!match?.markets?.result) return "";
  const p = match.markets.result;
  const ov = match.markets.over_2_5;
  const bt = match.markets.btts;
  const hn = match.home.short || match.home.name;
  const an = match.away.short || match.away.name;
  const base = {
    matchId: match.id,
    homeId: match.home.id,
    awayId: match.away.id,
    homeName: hn,
    awayName: an,
    kickoff: match.kickoff,
    league: match.league,
  };

  const options = [
    { key: "1", label: `MS 1 (${hn})`, short: "1", prob: p[0] },
    { key: "X", label: "MS X (Ber.)", short: "X", prob: p[1] },
    { key: "2", label: `MS 2 (${an})`, short: "2", prob: p[2] },
  ];
  if (ov) {
    options.push({ key: "O25", label: "2.5 Üst", short: "2.5 Üst", prob: ov[1] });
    options.push({ key: "U25", label: "2.5 Alt", short: "2.5 Alt", prob: ov[0] });
  }
  if (bt) {
    options.push({ key: "BTTS1", label: "KG Var", short: "KG Var", prob: bt[1] });
  }
  if (cm?.total != null) {
    const line = cm.mainLine ?? 9.5;
    const pOver = poissonOver(cm.total, line);
    const isOver = pOver >= 0.5;
    options.push({
      key: isOver ? `CO_${line}` : `CU_${line}`,
      label: `Korner ${line} ${isOver ? "Üst" : "Alt"}`,
      short: `🚩 ${line} ${isOver ? "Üst" : "Alt"}`,
      prob: isOver ? pOver : Math.max(0, 1 - pOver),
    });
  }

  const current = loadSlip().find((s) => s.matchId === match.id)?.marketKey ?? null;

  return `
    <div class="slip-quick" data-slip-bar
         data-home="${esc(match.home.name)}" data-home-short="${esc(hn)}"
         data-away="${esc(match.away.name)}" data-away-short="${esc(an)}"
         data-kickoff="${esc(match.kickoff)}"
         aria-label="Kupon sepetine hızlı ekle">
      <div class="sq-head">
        <span class="sq-label">🎫 Kupona ekle</span>
        <small class="sq-src">İddaa oranları yükleniyor…</small>
      </div>
      <div class="sq-pills">
        ${options.map((opt) => {
          const fairOdd = (1 / Math.max(0.02, opt.prob)).toFixed(2);
          const payload = JSON.stringify({ ...base, marketKey: opt.key, marketLabel: opt.label, prob: opt.prob });
          const on = current === opt.key;
          return `<button type="button" class="sq-pill${on ? " on" : ""}"
            data-slip-pick="${esc(payload)}" data-slip-match="${esc(match.id)}" data-slip-key="${esc(opt.key)}"
            data-fair-odd="${fairOdd}" aria-pressed="${on}">
            <span class="sq-name">${esc(opt.short)}</span>
            <em class="sq-odd is-fair" title="Model adil oran">${fairOdd}*</em>
            <b>%${pct(opt.prob)}</b>
          </button>`;
        }).join("")}
      </div>
    </div>`;
}

async function hydrateSlipQuickOdds() {
  const bar = document.querySelector("[data-slip-bar]");
  if (!bar) return;
  const srcEl = bar.querySelector(".sq-src");
  const fakeMatch = {
    home: { name: bar.dataset.home, short: bar.dataset.homeShort },
    away: { name: bar.dataset.away, short: bar.dataset.awayShort },
    kickoff: bar.dataset.kickoff,
  };
  try {
    const events = await fetchIddaaOdds();
    if (!bar.isConnected) return;
    const ev = findIddaaEvent(fakeMatch, events);
    if (!ev) {
      if (srcEl) srcEl.textContent = "İddaa bülteninde henüz yok · *model adil oran";
      return;
    }
    let matchedCount = 0;
    bar.querySelectorAll("[data-slip-pick]").forEach((btn) => {
      const oddEl = btn.querySelector(".sq-odd");
      if (!oddEl) return;
      const val = iddaaOddForMarket(ev, btn.dataset.slipKey);
      if (Number.isFinite(val) && val >= 1.01) {
        oddEl.textContent = val.toFixed(2);
        oddEl.classList.remove("is-fair");
        oddEl.classList.add("is-iddaa");
        oddEl.title = "Resmi İddaa oranı";
        matchedCount += 1;
      }
    });
    if (srcEl) {
      srcEl.textContent = matchedCount > 0
        ? "Resmi İddaa oranları · *korner model adil oran"
        : "*Model adil oran";
      if (matchedCount > 0) srcEl.classList.add("is-live");
    }
  } catch {
    if (srcEl && bar.isConnected) srcEl.textContent = "*Model adil oran";
  }
}

let slipIddaaEvents = null;

async function openSlipModal() {
  const slip = loadSlip();
  if (!slip.length) {
    toast("Sepetin boş — herhangi bir maçın Tahmin sekmesinden seçim ekleyebilirsin");
    return;
  }
  const host = el("filter-host");
  host.innerHTML = `
    <div class="coupon-scrim slip-scrim" data-slip-close aria-hidden="true"></div>
    <section class="coupon-panel slip-modal" role="dialog" aria-label="Kişisel kupon sepetim">
      <div class="coupon-head">
        <div>
          <h2>🎫 Kuponum</h2>
          <span>Seçtiğin tahminler · resmi İddaa oranları (1X2, 2.5 Alt/Üst, KG) ile birleşik hesap</span>
        </div>
        <button class="icon-btn" type="button" data-slip-close aria-label="Kapat">✕</button>
      </div>
      <div class="slip-body"></div>
    </section>`;
  renderSlipModalBody(true);
  try {
    slipIddaaEvents = await fetchIddaaOdds();
  } catch {
    slipIddaaEvents = [];
  }
  if (document.querySelector(".slip-modal")) {
    renderSlipModalBody(false);
  }
}

function renderSlipModalBody(loadingOdds = false) {
  const body = document.querySelector(".slip-modal .slip-body");
  if (!body) return;
  const slip = loadSlip();
  if (!slip.length) {
    closeSlipModal();
    return;
  }

  let combinedProb = 1;
  let iddaaTotal = 1;
  let iddaaMatched = 0;

  const rowsHTML = slip.map((item) => {
    combinedProb *= Math.max(0.01, Number(item.prob) || 0.01);
    let oddVal = null;
    const supportsIddaa = ["1", "X", "2", "O25", "U25", "BTTS1", "BTTS0"].includes(item.marketKey);
    if (slipIddaaEvents && supportsIddaa) {
      const fakeMatch = {
        home: { name: item.homeName, short: item.homeName },
        away: { name: item.awayName, short: item.awayName },
        kickoff: item.kickoff,
      };
      const ev = findIddaaEvent(fakeMatch, slipIddaaEvents);
      const v = iddaaOddForMarket(ev, item.marketKey);
      if (Number.isFinite(v) && v >= 1.01) {
        oddVal = v;
        iddaaTotal *= oddVal;
        iddaaMatched += 1;
      }
    }
    const oddBadge = oddVal != null
      ? `<span class="slip-odd" title="Resmi İddaa oranı">${oddVal.toFixed(2)}</span>`
      : loadingOdds && supportsIddaa
        ? `<span class="slip-odd muted">…</span>`
        : `<span class="slip-odd muted" title="Model adil oran">${(1 / Math.max(0.02, item.prob)).toFixed(2)}*</span>`;

    return `
      <div class="slip-row">
        <a class="slip-match" href="#/mac/${encodeURIComponent(item.matchId)}" data-slip-close>
          <div class="slip-crests">${crest(item.homeId)}${crest(item.awayId)}</div>
          <div class="slip-info">
            <b>${esc(item.homeName)} – ${esc(item.awayName)}</b>
            <small>${esc(item.marketLabel)} · Model %${pct(item.prob)}</small>
          </div>
        </a>
        <div class="slip-right">
          ${oddBadge}
          <button type="button" class="slip-del" data-slip-remove="${esc(item.matchId)}" aria-label="Çıkar">✕</button>
        </div>
      </div>`;
  }).join("");

  const modelFairOdds = 1 / Math.max(0.0005, combinedProb);
  const iddaaText = iddaaMatched === slip.length && slip.length > 0
    ? `${iddaaTotal.toFixed(2)}`
    : iddaaMatched > 0
      ? `${iddaaTotal.toFixed(2)} (${iddaaMatched}/${slip.length} İddaa)`
      : `${modelFairOdds.toFixed(2)}*`;

  body.innerHTML = `
    <div class="slip-list">${rowsHTML}</div>
    <div class="slip-summary">
      <div class="slip-stat">
        <span>Seçim</span>
        <b>${slip.length} maç</b>
      </div>
      <div class="slip-stat">
        <span>Birleşik olasılık</span>
        <b class="accent">%${(combinedProb * 100).toFixed(1)}</b>
      </div>
      <div class="slip-stat">
        <span>${iddaaMatched > 0 ? "İddaa oran" : "Model adil oran"}</span>
        <b>${iddaaText}</b>
      </div>
    </div>
    <div class="slip-actions">
      <button type="button" class="slip-btn ghost" data-slip-clear>Sepeti temizle</button>
      <button type="button" class="slip-btn primary" data-copy-slip>Kuponu kopyala</button>
    </div>
    <p class="slip-note">* Resmi İddaa oranları 1X2, 2.5 Alt/Üst ve KG pazarlarında otomatik çekilir; bültende olmayan pazarlarda modelin adil karşılığı gösterilir. Bilgi amaçlıdır.</p>`;
}

/* Marka ve "Tüm maçlar" bağlantıları "en başa dön" demek, "kaldığın yere
   dön" değil. Kaydırma hafızası geri tuşu için var; oradan gelen kullanıcı
   bıraktığı yeri bulmalı, ama ana sayfaya bilerek dönen en üstten
   başlamalı.

   İki durum da ele alınıyor: başka bir sayfadan gelince route() hafızadaki
   konuma atlıyordu (kayıt siliniyor), zaten ana sayfadayken ise hash
   değişmediği için hiçbir şey olmuyordu (elle yukarı kaydırılıyor). */
document.addEventListener("click", (event) => {
  const home = event.target.closest('a[href="#/"]');
  if (!home) return;
  resetHomeContext = true;
  scrollMemory.delete("#/");
  scrollMemory.delete("");
  window.scrollTo({ top: 0, behavior: "auto" });
});

let resetHomeContext = false;

window.addEventListener("hashchange", (event) => {
  // Ayrıldığımız görünümün konumu saklanıyor.
  const from = new URL(event.oldURL).hash;
  scrollMemory.set(from, window.scrollY);
  setDrawer(false);
  const newHash = new URL(event.newURL).hash;
  if (resetHomeContext && (!newHash || newHash === "#/" || newHash === "#")) {
    state.day = null;
    state.stripStart = null;
  }
  resetHomeContext = false;
  // Maç, lig veya takım sayfası kapanıp ana sayfaya geri dönülünce
  // seçili gün korunmalı. Yalnızca marka/Tüm maçlar bağlantısı bu değeri
  // bilerek sıfırlıyor.
  state.calOpen = false; state.calMonth = null;
  route();
});

// Ağ erişimi asılı kalırsa yalnızca canlı kontrolüne bağlı yüzde 78–96'dan
// kilitleyip kullanıcının tümünü bekletmesin. Maksimum 15 saniye.
setTimeout(() => {
  finishBootLoader("Yükleme süresi aşıldı; sayfa açılıyor");
}, 15_000);

syncMotionButton();
syncSoundButton();
syncSlipUI();
route();
