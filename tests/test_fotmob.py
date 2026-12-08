import json

from pipeline.sources import fotmob


def test_unauthorized_response_uses_public_page_from_same_source(monkeypatch):
    calls = []
    page_data = {"fixtures": {"allMatches": [{"id": "123"}]}}

    class Response:
        def __init__(self, status_code, text="", headers=None):
            self.status_code = status_code
            self.text = text
            self.headers = headers or {}

        def raise_for_status(self):
            if self.status_code != 200:
                raise fotmob.requests.HTTPError(f"HTTP {self.status_code}")

        def json(self):
            return json.loads(self.text)

    def get(*args, **kwargs):
        calls.append((args, kwargs))
        if len(calls) == 1:
            return Response(401, headers={"x-mas-rejected": "missing"})
        return Response(200, (
            '<script id="__NEXT_DATA__" type="application/json">'
            + json.dumps({"props": {"pageProps": page_data}})
            + "</script>"
        ))

    monkeypatch.setattr(fotmob.requests, "get", get)

    result = fotmob._get(
        "https://www.fotmob.com/api/data/leagues",
        {"id": 47, "season": "2026/2027"},
    )

    assert result["fixtures"]["allMatches"] == [{"id": "123"}]
    assert result["allAvailableSeasons"] == ["2026/2027"]
    assert result["details"]["selectedSeason"] == "2026/2027"
    assert len(calls) == 2
    assert calls[1][0][0] == "https://www.fotmob.com/leagues/47/overview"
    assert calls[1][1]["params"] == {"season": "2026/2027"}
