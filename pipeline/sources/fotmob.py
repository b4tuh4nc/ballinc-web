"""FotMob veri kaynağı — Understat kapsamı dışındaki ligler (şu an Süper Lig).

SofaScore'un yerini aldı. İçerik olarak denk ama tek bir kritik farkı var:
düz `requests` ile erişilebiliyor. SofaScore, Cloudflare arkasında olduğu için
headless Chrome gerektiriyordu ve GitHub Actions runner'larının veri merkezi
IP'lerini engelliyordu; bu yüzden Süper Lig verisi CI'da hiç tazelenemiyordu.

Takım kimliği olarak FotMob'un sayısal `id`si kullanılıyor — Understat'ta
olduğu gibi, isim eşleştirme koduna gerek yok.
"""

from __future__ import annotations

import json
import re
import time
from typing import Any

import pandas as pd
import requests

from pipeline.config import LEAGUES, league_format
from pipeline.sources.understat import COLUMNS

BASE_URL = "https://www.fotmob.com/api/data/leagues"

HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
        "(KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36"
    ),
    "Accept": "application/json",
}

SCORE_RE = re.compile(r"^\s*(\d+)\s*-\s*(\d+)\s*$")


class FotmobError(RuntimeError):
    pass


def _get_public_league_page(params: dict) -> Any:
    league_id = str(params.get("id", ""))
    season = params.get("season")
    if not league_id.isdigit() or not season:
        raise FotmobError("FotMob herkese açık lig sayfası için lig/sezon parametresi eksik")

    url = f"https://www.fotmob.com/leagues/{league_id}/overview"
    try:
        response = requests.get(
            url,
            params={"season": season},
            headers={**HEADERS, "Accept": "text/html,application/xhtml+xml"},
            timeout=30,
        )
        response.raise_for_status()
    except requests.RequestException as exc:
        raise FotmobError(f"herkese açık lig sayfası alınamadı ({exc})") from exc

    match = re.search(
        r'<script id="__NEXT_DATA__"[^>]*>(.*?)</script>',
        response.text,
        re.DOTALL,
    )
    if not match:
        raise FotmobError("herkese açık lig sayfasında maç verisi bulunamadı")

    try:
        payload = json.loads(match.group(1))
        page_data = payload["props"]["pageProps"]
    except (json.JSONDecodeError, KeyError, TypeError) as exc:
        raise FotmobError("herkese açık lig sayfasındaki maç verisi okunamadı") from exc
    if not isinstance(page_data, dict) or not isinstance(page_data.get("fixtures"), dict):
        raise FotmobError("herkese açık lig sayfasında fikstür verisi eksik")
    fixtures = page_data["fixtures"]
    return {
        "allAvailableSeasons": [season],
        "fixtures": fixtures,
        "details": {"selectedSeason": season},
    }


def _season_param(season: str) -> str:
    """'2026_2027' -> '2026/2027'"""
    return season.replace("_", "/")


def _get(url: str, params: dict, retries: int = 3, backoff: float = 2.0) -> Any:
    last = None
    for attempt in range(retries):
        try:
            response = requests.get(url, params=params, headers=HEADERS, timeout=30)
            if response.status_code == 200:
                return response.json()
            last = f"HTTP {response.status_code}"
            if response.status_code in (401, 403):
                rejected = response.headers.get("x-mas-rejected")
                if rejected:
                    last += f" (x-mas-rejected: {rejected})"
                try:
                    return _get_public_league_page(params)
                except FotmobError as exc:
                    last += f"; herkese açık sayfa yedeği başarısız ({exc})"
                break
        except (requests.RequestException, ValueError) as exc:
            last = f"{type(exc).__name__}: {exc}"
        if attempt < retries - 1:
            time.sleep(backoff * (attempt + 1))
    raise FotmobError(f"{url} {params} alınamadı ({last})")


def _row(match: dict, league: str, season: str) -> dict | None:
    status = match.get("status") or {}
    home, away = match.get("home") or {}, match.get("away") or {}
    if not home.get("id") or not away.get("id") or not status.get("utcTime"):
        return None

    finished = bool(status.get("finished")) and not status.get("cancelled")
    home_goals = away_goals = None
    if finished:
        found = SCORE_RE.match(str(status.get("scoreStr") or ""))
        if found:
            home_goals, away_goals = float(found.group(1)), float(found.group(2))
        else:
            finished = False  # skor okunamadıysa oynanmamış say, uydurma

    return {
        "match_id": f"fm{match['id']}",
        "datetime": pd.to_datetime(status["utcTime"]).tz_convert(None),
        "league": league,
        "season": season,
        "home_id": f"fm{home['id']}",
        "away_id": f"fm{away['id']}",
        "home_team": home.get("name"),
        "away_team": away.get("name"),
        "home_short": home.get("shortName"),
        "away_short": away.get("shortName"),
        "home_goals": home_goals,
        "away_goals": away_goals,
        "home_xg": None,   # lig fikstür ucunda xG yok
        "away_xg": None,
        "is_result": finished,
    }


def drop_non_league(df: pd.DataFrame) -> pd.DataFrame:
    """Kupa ve hazırlık maçlarını ayıklar — kadro büyüklüğü varsaymadan.

    Ligdeki her takım 2*(N-1) maç oynar (34-38 civarı); kupada karşılaşılan
    alt lig takımı bir veya iki kez görünür. Medyanın yarısı bu ikisini
    temiz ayırır ve ligin kaç takımlı olduğunu bilmeyi gerektirmez.

    Bu, sabit bir takım sayısına göre "en çok oynayan N takımı al" demekten
    daha güvenli: Süper Lig 2023/24'te 20, 2024/25'te 19, sonra 18 takımlıydı
    ve sabit bir N gerçek lig maçlarını kırpıyordu.
    """
    if df.empty:
        return df
    counts = pd.concat([df["home_id"], df["away_id"]]).value_counts()
    roster = set(counts[counts >= counts.median() * 0.5].index)
    return df[df["home_id"].isin(roster) & df["away_id"].isin(roster)]


def league_id(league: str) -> int:
    league_id_value = LEAGUES[league].get("fotmob")
    if not league_id_value:
        raise ValueError(f"{league} FotMob kapsamında değil")
    return league_id_value


def fetch_matches(league: str, season: str) -> list[dict]:
    """Ham maç listesi. Sezon FotMob'da yoksa boş liste."""
    wanted = _season_param(season)
    payload = _get(BASE_URL, {"id": league_id(league), "season": wanted})

    available = payload.get("allAvailableSeasons") or []
    if not available:
        raise FotmobError(
            f"lig {league_id(league)} için sezon listesi boş — erişim engellenmiş olabilir"
        )
    if wanted not in available:
        return []

    returned = (payload.get("details") or {}).get("selectedSeason")
    if returned and returned != wanted:
        raise FotmobError(f"{wanted} istendi ama {returned} döndü")

    return (payload.get("fixtures") or {}).get("allMatches") or []


def teams_and_rounds(matches: list[dict]) -> tuple[dict[str, str], dict[tuple[str, str], int]]:
    """Ham maç listesinden takım adları ve (ev, deplasman) → hafta eşlemesi.

    Hafta numarası FotMob'un kendi `roundName` alanından geliyor; tarihten
    tahmin etmeye çalışmak ertelenen maçlarda yanlış sonuç verir.
    """
    teams: dict[str, str] = {}
    rounds: dict[tuple[str, str], int] = {}
    for match in matches:
        home, away = match.get("home") or {}, match.get("away") or {}
        if not home.get("id") or not away.get("id"):
            continue
        teams[str(home["id"])] = home.get("name")
        teams[str(away["id"])] = away.get("name")
        round_no = match.get("roundName")
        if isinstance(round_no, int):
            rounds[(str(home["id"]), str(away["id"]))] = round_no
    return teams, rounds


def fetch_league_season(league: str, season: str) -> pd.DataFrame:
    """Bir lig-sezonu Understat ile aynı şemada döndürür."""
    matches = fetch_matches(league, season)
    if not matches:
        return pd.DataFrame(columns=COLUMNS)

    _, rounds = teams_and_rounds(matches)
    rows = [r for r in (_row(m, league, season) for m in matches) if r]
    for row in rows:
        key = (row["home_id"].removeprefix("fm"), row["away_id"].removeprefix("fm"))
        row["round"] = rounds.get(key)
    if not rows:
        return pd.DataFrame(columns=COLUMNS)

    df = pd.DataFrame(rows, columns=COLUMNS).drop_duplicates(subset=["match_id"])

    fmt = league_format(league)
    if fmt != "cup":
        # Kupada takım başına maç sayısı zaten eşit değil; bu filtre orada
        # gerçek maçları atardı.
        df = drop_non_league(df)
    if fmt == "double":
        # Çift devreli ligde bir eşleşme sahada bir kez oynanır, fazlası
        # sızmış kupa maçıdır. Split formatta ise aynı eşleşme aynı sahada
        # tekrar oynanıyor (İskoçya'da takımlar 3-4 kez karşılaşıyor) ve bu
        # satır gerçek lig maçlarını sessizce siliyor.
        df = df.drop_duplicates(subset=["home_id", "away_id"], keep="first")

    for col in ("home_goals", "away_goals", "home_xg", "away_xg"):
        df[col] = pd.to_numeric(df[col], errors="coerce").astype("float64")
    df["is_result"] = df["is_result"].astype(bool)
    df["has_xg"] = False
    return df.sort_values("datetime").reset_index(drop=True)


def fetch_international_season(league: str, year: str) -> pd.DataFrame:
    """Milli takım turnuvası — yıl bazlı sezon parametresiyle FotMob'dan çeker.

    Kulüp ligleri '2026/2027' sezon formatı kullanırken milli takım
    turnuvaları '2024', '2026' gibi tek yıl kullanır. Bu fonksiyon o farkı
    kapsüller ve takım kimliklerine 'nt' öneki ekler: milli takım kimliği
    kulüp kimliğiyle çakışmamalı (farklı Elo geçmişi, farklı form, farklı
    model girdileri).

    drop_non_league uygulanmıyor — milli takım turnuvası zaten kupa formatında,
    ve turnuvaya katılan her milli takım eşit sayıda maç oynamıyor.
    """
    lid = league_id(league)
    fotmob_season = year.replace("_", "/")
    payload = _get(BASE_URL, {"id": lid, "season": fotmob_season})

    available = payload.get("allAvailableSeasons") or []
    if not available:
        raise FotmobError(
            f"lig {lid} ({league}) için sezon listesi boş — erişim engellenmiş olabilir"
        )
    if fotmob_season not in available:
        return pd.DataFrame(columns=COLUMNS)

    returned = (payload.get("details") or {}).get("selectedSeason")
    if returned and returned != fotmob_season:
        raise FotmobError(f"{fotmob_season} istendi ama {returned} döndü")

    matches = (payload.get("fixtures") or {}).get("allMatches") or []
    if not matches:
        return pd.DataFrame(columns=COLUMNS)

    _, rounds = teams_and_rounds(matches)
    rows = []
    for m in matches:
        r = _row(m, league, year)
        if r is None:
            continue
        # Milli takım kimliğine 'nt' öneki ekle (kulüp 'fm' önekinden ayrı)
        r["home_id"] = "nt" + str(m["home"]["id"])
        r["away_id"] = "nt" + str(m["away"]["id"])
        r["match_id"] = f"{league}-{year}-{r['home_id']}-{r['away_id']}"
        key = (str(m["home"]["id"]), str(m["away"]["id"]))
        r["round"] = rounds.get(key)
        rows.append(r)

    if not rows:
        return pd.DataFrame(columns=COLUMNS)

    df = pd.DataFrame(rows, columns=COLUMNS).drop_duplicates(subset=["match_id"])
    for col in ("home_goals", "away_goals", "home_xg", "away_xg"):
        df[col] = pd.to_numeric(df[col], errors="coerce").astype("float64")
    df["is_result"] = df["is_result"].astype(bool)
    df["has_xg"] = False
    df["season"] = year  # Uluslararası: sezon = turnuva yılı

    return df.sort_values("datetime").reset_index(drop=True)

