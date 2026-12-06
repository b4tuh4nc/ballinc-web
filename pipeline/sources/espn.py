"""ESPN public soccer scoreboard fallback.

Used when Understat or FotMob rejects live fixtures and results.
Only normalized fixture/result data is returned; no xG is claimed.
"""

from __future__ import annotations

from difflib import get_close_matches

import pandas as pd
import requests

from pipeline import crosswalk
from pipeline.sources.understat import COLUMNS

BASE_URL = "https://site.api.espn.com/apis/site/v2/sports/soccer"

LEAGUE_SLUGS = {
    "EPL": "eng.1",
    "La_Liga": "esp.1",
    "Serie_A": "ita.1",
    "Bundesliga": "ger.1",
    "Ligue_1": "fra.1",
    "TSL": "tur.1",
    "NED": "ned.1",
    "POR": "por.1",
    "BEL": "bel.1",
    "SCO": "sco.1",
    "GRE": "gre.1",
    "CZE": "cze.1",
    "DEN": "den.1",
    "AUT": "aut.1",
    "SUI": "sui.1",
    "POL": "pol.1",
    "CRO": "cro.1",
}


class EspnError(RuntimeError):
    pass


def _normalize_name(value: str) -> str:
    return " ".join(str(value).lower().replace("&", "and").split())


def _team_id(name: str) -> str:
    entries = crosswalk.load()
    names: dict[str, str] = {}
    for understat_id, entry in entries.items():
        for key in ("understat_name", "fotmob_name"):
            candidate = entry.get(key)
            if candidate:
                names[_normalize_name(candidate)] = understat_id

    normalized = _normalize_name(name)
    if normalized in names:
        return f"us{names[normalized].removeprefix('us')}" if names[normalized].startswith("us") else names[normalized]

    matches = get_close_matches(normalized, names, n=1, cutoff=0.78)
    if matches:
        found = names[matches[0]]
        return f"us{found.removeprefix('us')}" if found.startswith("us") else found
    return ""


def fetch_league_season(league: str, season: str) -> pd.DataFrame:
    slug = LEAGUE_SLUGS.get(league)
    if not slug:
        raise EspnError(f"{league} ESPN kapsaminda degil")

    start = season.split("_")[0]
    end = season.split("_")[-1]
    url = f"{BASE_URL}/{slug}/scoreboard"
    payload_events = []
    seen_events = set()
    for year in (int(start), int(end)):
        month_start = 8 if year == int(start) else 1
        month_end = 12 if year == int(start) else 7
        for month in range(month_start, month_end + 1):
            try:
                response = requests.get(
                    url,
                    params={"dates": f"{year}{month:02d}", "limit": 1000},
                    headers={"User-Agent": "Mozilla/5.0"},
                    timeout=30,
                )
                if response.status_code != 200:
                    continue
                payload = response.json()
            except (requests.RequestException, ValueError):
                continue
            for event in payload.get("events", []):
                event_id = str(event.get("id") or "")
                if event_id and event_id not in seen_events:
                    seen_events.add(event_id)
                    payload_events.append(event)

    if not payload_events:
        raise EspnError("ESPN sezonda mac vermedi")

    rows = []
    for event in payload_events:
        competition = (event.get("competitions") or [{}])[0]
        competitors = competition.get("competitors") or []
        home = next((item for item in competitors if item.get("homeAway") == "home"), None)
        away = next((item for item in competitors if item.get("homeAway") == "away"), None)
        if not home or not away:
            continue

        status = event.get("status") or {}
        status_type = status.get("type") or {}
        completed = bool(status_type.get("completed"))
        if status_type.get("name") == "STATUS_FULL_TIME":
            completed = True

        home_team = home.get("team") or {}
        away_team = away.get("team") or {}
        home_name = home_team.get("displayName") or home_team.get("shortDisplayName")
        away_name = away_team.get("displayName") or away_team.get("shortDisplayName")
        home_goals = float(home.get("score")) if completed and str(home.get("score", "")).strip() else None
        away_goals = float(away.get("score")) if completed and str(away.get("score", "")).strip() else None

        home_id = _team_id(home_name)
        away_id = _team_id(away_name)
        if not home_id:
            home_id = f"espn{home_team.get('id', '')}"
        if not away_id:
            away_id = f"espn{away_team.get('id', '')}"

        rows.append({
            "match_id": f"espn{event.get('id')}",
            "datetime": pd.to_datetime(event.get("date"), utc=True).tz_convert(None),
            "league": league,
            "season": season,
            "home_id": home_id,
            "away_id": away_id,
            "home_team": home_name,
            "away_team": away_name,
            "home_short": home_team.get("abbreviation"),
            "away_short": away_team.get("abbreviation"),
            "home_goals": home_goals,
            "away_goals": away_goals,
            "home_xg": None,
            "away_xg": None,
            "is_result": completed,
            "round": None,
        })

    if not rows:
        return pd.DataFrame(columns=COLUMNS)

    df = pd.DataFrame(rows, columns=COLUMNS)
    df["is_result"] = df["is_result"].astype(bool)
    df["has_xg"] = False
    return df.sort_values("datetime").reset_index(drop=True)
