from __future__ import annotations

import json
from types import SimpleNamespace

from pipeline import details


def test_fetch_detail_falls_back_to_public_match_page(monkeypatch):
    content = {
        "matchFacts": {"infoBox": {}},
        "stats": {
            "Periods": {
                "All": {"stats": [{"stats": [
                    {"key": "corners", "stats": ["6", "4"]},
                ]}]},
                "FirstHalf": {"stats": [{"stats": [
                    {"key": "corners", "stats": ["2", "1"]},
                ]}]},
            },
        },
    }
    page_data = {"props": {"pageProps": {"content": content}}}
    page = SimpleNamespace(
        status_code=200,
        text=f'<script id="__NEXT_DATA__">{json.dumps(page_data)}</script>',
    )
    requests = []

    def fake_get(url, **kwargs):
        requests.append(url)
        if url == details.DETAIL_URL:
            return SimpleNamespace(status_code=401)
        if url == f"{details.MATCH_PAGE_URL}/123456":
            return page
        raise AssertionError(f"Unexpected URL: {url}")

    monkeypatch.setattr(details.requests, "get", fake_get)

    result = details.fetch_detail("123456")

    assert result is not None
    assert result["home_corners"] == 6
    assert result["away_corners"] == 4
    assert result["home_ht_corners"] == 2
    assert result["away_ht_corners"] == 1
    assert requests == [details.DETAIL_URL, f"{details.MATCH_PAGE_URL}/123456"]


def test_process_spends_budget_on_most_recent_matches(monkeypatch, tmp_path):
    raw_path = tmp_path / "raw.parquet"
    raw_path.touch()
    matches = details.pd.DataFrame({
        "match_id": ["older", "recent"],
        "is_result": [True, True],
        "datetime": details.pd.to_datetime(["2025-08-01", "2025-08-08"]),
        "home_id": ["home-1", "home-2"],
        "away_id": ["away-1", "away-2"],
    })
    mapping = details.pd.DataFrame({
        "home_id": ["home-1", "home-2"],
        "away_id": ["away-1", "away-2"],
        "datetime": matches["datetime"],
        "fotmob_id": ["older-id", "recent-id"],
    })
    fetched = []

    monkeypatch.setattr(details, "raw_path", lambda *_: raw_path)
    monkeypatch.setattr(details.pd, "read_parquet", lambda *_: matches.copy())
    monkeypatch.setattr(
        details, "load_cache", lambda *_: details.pd.DataFrame(columns=details.COLUMNS),
    )
    monkeypatch.setattr(details, "fixture_ids", lambda *_: mapping)
    monkeypatch.setattr(details, "fetch_detail", lambda match_id: (
        fetched.append(match_id) or {"home_corners": 1.0}
    ))
    monkeypatch.setattr(details.time, "sleep", lambda *_: None)
    monkeypatch.setattr(details, "DETAILS_DIR", tmp_path / "details")
    monkeypatch.setattr(details.pd.DataFrame, "to_parquet", lambda *_, **__: None)

    spent, remaining = details.process("TSL", "2025_2026", budget=2)

    assert fetched == ["recent-id"]
    assert spent == 2
    assert remaining == 1
