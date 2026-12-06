<<<<<<< HEAD
"""Ham veri girişi: kaynaklardan çek, data/raw/<lig>_<sezon>.parquet olarak yaz.

Yazım atomik (geçici dosya -> rename): yarıda kesilen bir çekim mevcut
dosyayı bozmaz. Eski sistemde bozuk parquet'ler sessizce üretiliyordu.
"""

from __future__ import annotations

import argparse
import sys
import time

import pandas as pd

from pipeline import crosswalk
from pipeline.config import (
    ARCHIVE_SEASONS,
    FOTMOB_PRIMARY_LEAGUES,
    LEAGUES,
    NATIONAL_LEAGUES,
    RAW_DIR,
    SEASONS,
    UNDERSTAT_LEAGUES,
    seasons_for,
    raw_path,
    season_label,
)
from pipeline.sources import fotmob, understat


def _write_atomic(df: pd.DataFrame, path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".parquet.tmp")
    df.to_parquet(tmp, index=False)
    tmp.replace(path)


def canonicalise(df: pd.DataFrame, league: str) -> pd.DataFrame:
    """Takım ve maç kimliklerini kaynaktan bağımsız hale getirir.

    İki sorunu birden çözüyor:

    1. Bir lig-sezon yedek kaynaktan gelirse (Understat henüz yayınlamamışsa
       FotMob'dan) takımlar `fm...` kimliğiyle gelir ve aynı takımın önceki
       sezonlardaki `us...` geçmişinden kopar. Elo ve form sıfırlanmış olur.
       Crosswalk ile kanonik kimliğe çevriliyor.

    2. Maç kimliği kaynağın kendi id'siydi; kaynak değişince aynı maçın
       kimliği de değişiyordu. Artık (lig, sezon, ev, deplasman) üçlüsünden
       türetiliyor — bir fikstürü tek anlamlı şekilde tanımlayan şey zaten bu.
       Böylece kaydedilmiş bir tahmin, maç başka bir kaynaktan gelse de
       sonucuyla eşleşebiliyor.
    """
    if df.empty:
        return df

    # Eskiden yalnızca Understat ligleri için çalışıyordu; Avrupa kupaları
    # eklenince bu bir kimlik kopmasına yol açtı. Barcelona ligde `us148`,
    # kupada `fm8634` oluyordu — model için iki ayrı takım, dolayısıyla
    # kupadaki Elo'su lig formundan kopuk 1500'den başlıyordu. Artık her
    # yarışmada deneniyor; karşılığı olmayan takım (Süper Lig, yabancı
    # kulüpler) kendi `fm` kimliğinde kalıyor, yani bu kayıpsız.
    if True:
        entries = crosswalk.load()
        by_fotmob = {e["fotmob_id"]: (us_id, e["understat_name"])
                     for us_id, e in entries.items()}
        for side in ("home", "away"):
            ids, names = [], []
            for team_id, name in zip(df[f"{side}_id"], df[f"{side}_team"]):
                found = by_fotmob.get(str(team_id).removeprefix("fm"))
                if str(team_id).startswith("fm") and found:
                    ids.append(found[0])
                    names.append(found[1])
                else:
                    ids.append(team_id)
                    names.append(name)
            df[f"{side}_id"] = ids
            df[f"{side}_team"] = names

    base = (df["league"] + "-" + df["season"] + "-"
            + df["home_id"] + "-" + df["away_id"])
    # Split formatlı liglerde aynı eşleşme aynı sahada birden çok kez
    # oynanıyor (İskoçya'da 3-4 kez). Sadece takımlardan türetilen kimlik
    # o maçlarda çakışıyordu. Kaçıncı karşılaşma olduğu kronolojik sırayla
    # ekleniyor; ilk karşılaşma eksiz kalıyor ki çift devreli liglerin
    # mevcut kimlikleri değişmesin.
    order = df.groupby(base.values)["datetime"].rank(method="first").astype(int)
    df["match_id"] = base.where(order == 1, base + "-" + order.astype(str))
    return df


def _skip_archived(league: str, season: str) -> bool:
    """Biten sezonlar bir daha değişmiyor; dosyası varsa yeniden çekilmiyor.

    Bu olmadan her koşuda 13 sezon × 6 lig indirilirdi: hem yavaş hem
    kaynağa gereksiz yük.
    """
    return season in ARCHIVE_SEASONS and raw_path(league, season).exists()


def ingest_understat(leagues: list[str], seasons: list[str]) -> int:
    failures = 0
    archived = 0
    for league in leagues:
        for season in seasons:
            if _skip_archived(league, season):
                archived += 1
                continue
            label = f"{league} {season_label(season)}"
            understat_unavailable = False
            try:
                df = understat.fetch_league_season(league, season)
            except understat.UnderstatUnavailableError as exc:
                print(f"  ! {label:24s} Understat erişilemiyor, FotMob yedeği "
                      f"deneniyor ({exc})")
                df = None
                understat_unavailable = True
            except understat.UnderstatError as exc:
                print(f"  ✗ {label:24s} {exc}")
                failures += 1
                continue

            source = "Understat"
            if df is None or df.empty:
                # Understat sezon başında fikstürü geç yayınlayabiliyor
                # (Bundesliga 26/27 böyleydi). Oynanmamış maçlarda xG zaten
                # yok, dolayısıyla FotMob'dan gelen fikstür hiçbir şey
                # kaybettirmiyor; Understat yayınlayınca devralıyor.
                try:
                    df = fotmob.fetch_league_season(league, season)
                    source = "FotMob (yedek)"
                except Exception as exc:
                    if understat_unavailable:
                        print(f"  ✗ {label:24s} Understat ve FotMob yedeği "
                              f"başarısız ({type(exc).__name__}: {exc})")
                        failures += 1
                    else:
                        print(f"  · {label:24s} fikstür yok, yedek kaynak da "
                              f"başarısız ({type(exc).__name__})")
                    continue
                if df.empty:
                    if understat_unavailable:
                        print(f"  ✗ {label:24s} Understat erişilemiyor ve "
                              "FotMob yedeğinde fikstür yok")
                        failures += 1
                    else:
                        print(f"  · {label:24s} fikstür henüz yayınlanmamış, atlandı")
                    continue

            df = canonicalise(df, league)
            played = int(df["is_result"].sum())
            with_xg = int(df["has_xg"].sum())
            _write_atomic(df, raw_path(league, season))
            print(
                f"  ✓ {label:24s} {len(df):3d} maç  "
                f"({played:3d} oynanmış, {with_xg:3d} xG'li)"
                + ("" if source == "Understat" else f"  [{source}]")
            )
    if archived:
        print(f"  · {archived} arşiv sezonu yerinde, yeniden çekilmedi")
    return failures


def ingest_fotmob(leagues: list[str], seasons: list[str]) -> int:
    """FotMob — Understat kapsamı dışındaki ligler.

    Çekim başarısızsa diskteki mevcut dosya korunuyor ve bu bir hata değil
    "tazelenemedi" olarak sayılıyor: tek bir ligin erişim sorunu bütün
    gecelik akışı durdurmamalı.
    """
    failures = 0
    archived = 0
    for league in leagues:
        for season in seasons:
            if _skip_archived(league, season):
                archived += 1
                continue
            label = f"{league} {season_label(season)}"
            path = raw_path(league, season)
            try:
                df = fotmob.fetch_league_season(league, season)
            except Exception as exc:
                if path.exists():
                    print(f"  ! {label:24s} tazelenemedi, mevcut veri korundu "
                          f"({type(exc).__name__}: {exc})")
                else:
                    print(f"  ✗ {label:24s} {type(exc).__name__}: {exc}")
                    failures += 1
                continue

            if df.empty:
                print(f"  · {label:24s} sezon henüz açılmamış, atlandı")
                continue

            df = canonicalise(df, league)
            teams = len(set(df["home_id"]) | set(df["away_id"]))
            played = int(df["is_result"].sum())
            _write_atomic(df, path)
            print(f"  ✓ {label:24s} {len(df):3d} maç, {teams:2d} takım  "
                  f"({played:3d} oynanmış, xG yok)")
            time.sleep(1.0)
    if archived:
        print(f"  · {archived} arşiv sezonu yerinde, yeniden çekilmedi")
    return failures


def ingest_national(leagues: list[str]) -> int:
    """Milli takım yarışmaları — yıl bazlı sezonlarla FotMob'dan çeker.

    Kulüp liglerinden farkı: sezon parametresi "2024/2025" yerine "2024" gibi
    tek yıl. Arşiv mantığı aynı: mevcut dosya varsa yeniden çekilmiyor.
    """
    from pipeline.config import INTERNATIONAL_SEASONS
    failures = 0
    archived = 0
    for league in leagues:
        years = INTERNATIONAL_SEASONS.get(league, [])
        for year in years:
            path = raw_path(league, year)
            is_latest = (year == years[-1])
            if path.exists() and not is_latest:
                archived += 1
                continue
            label = f"{league} {year}"
            try:
                df = fotmob.fetch_international_season(league, year)
            except Exception as exc:
                if path.exists():
                    print(f"  ! {label:24s} tazelenemedi, mevcut veri korundu "
                          f"({type(exc).__name__}: {exc})")
                else:
                    print(f"  ✗ {label:24s} {type(exc).__name__}: {exc}")
                continue

            if df.empty:
                print(f"  · {label:24s} turnuva henüz açılmamış veya verisi yok, atlandı")
                continue

            df = canonicalise(df, league)
            teams = len(set(df["home_id"]) | set(df["away_id"]))
            played = int(df["is_result"].sum())
            _write_atomic(df, path)
            print(f"  ✓ {label:24s} {len(df):3d} maç, {teams:2d} takım  "
                  f"({played:3d} oynanmış, xG yok)")
            import time; time.sleep(1.0)
    if archived:
        print(f"  · {archived} turnuva yılı yerinde, yeniden çekilmedi")
    return failures


def main() -> int:
    parser = argparse.ArgumentParser(description="Ham maç verisini çeker")
    parser.add_argument("--leagues", nargs="*", default=None,
                        help="varsayılan: yapılandırmadaki bütün ligler")
    parser.add_argument("--seasons", nargs="*", default=None,
                        help="varsayılan: her lig için uygun sezonlar")
    args = parser.parse_args()

    wanted = set(args.leagues) if args.leagues else None
    us = [l for l in UNDERSTAT_LEAGUES if wanted is None or l in wanted]
    fm = [l for l in FOTMOB_PRIMARY_LEAGUES if wanted is None or l in wanted]
    nt = [l for l in NATIONAL_LEAGUES if wanted is None or l in wanted]

    failures = 0
    if us:
        print(f"Understat → {RAW_DIR}")
        failures += ingest_understat(us, args.seasons or SEASONS)
    if fm:
        print(f"\nFotMob → {RAW_DIR}")
        # Avrupa kupaları ve besleyici ligler FotMob'da 2021/22'ye kadar var;
        # daha eskisini istemek her koşuda boşa istek demek.
        for league in fm:
            failures += ingest_fotmob([league],
                                      args.seasons or seasons_for(league))
    if nt:
        print(f"\nFotMob (Milli Takımlar) → {RAW_DIR}")
        failures += ingest_national(nt)

    if failures:
        print(f"\n{failures} lig-sezon çekilemedi.")
        return 1
    print("\nGiriş tamam.")
    return 0


if __name__ == "__main__":
    sys.exit(main())

=======
"""Ham veri girişi: kaynaklardan çek, data/raw/<lig>_<sezon>.parquet olarak yaz.

Yazım atomik (geçici dosya -> rename): yarıda kesilen bir çekim mevcut
dosyayı bozmaz. Eski sistemde bozuk parquet'ler sessizce üretiliyordu.
"""

from __future__ import annotations

import argparse
import sys
import time

import pandas as pd

from pipeline import crosswalk
from pipeline.config import (
    ARCHIVE_SEASONS,
    FOTMOB_PRIMARY_LEAGUES,
    LEAGUES,
    NATIONAL_LEAGUES,
    RAW_DIR,
    SEASONS,
    UNDERSTAT_LEAGUES,
    seasons_for,
    raw_path,
    season_label,
)
from pipeline.sources import fotmob, understat


def _write_atomic(df: pd.DataFrame, path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".parquet.tmp")
    df.to_parquet(tmp, index=False)
    tmp.replace(path)


def canonicalise(df: pd.DataFrame, league: str) -> pd.DataFrame:
    """Takım ve maç kimliklerini kaynaktan bağımsız hale getirir.

    İki sorunu birden çözüyor:

    1. Bir lig-sezon yedek kaynaktan gelirse (Understat henüz yayınlamamışsa
       FotMob'dan) takımlar `fm...` kimliğiyle gelir ve aynı takımın önceki
       sezonlardaki `us...` geçmişinden kopar. Elo ve form sıfırlanmış olur.
       Crosswalk ile kanonik kimliğe çevriliyor.

    2. Maç kimliği kaynağın kendi id'siydi; kaynak değişince aynı maçın
       kimliği de değişiyordu. Artık (lig, sezon, ev, deplasman) üçlüsünden
       türetiliyor — bir fikstürü tek anlamlı şekilde tanımlayan şey zaten bu.
       Böylece kaydedilmiş bir tahmin, maç başka bir kaynaktan gelse de
       sonucuyla eşleşebiliyor.
    """
    if df.empty:
        return df

    # Eskiden yalnızca Understat ligleri için çalışıyordu; Avrupa kupaları
    # eklenince bu bir kimlik kopmasına yol açtı. Barcelona ligde `us148`,
    # kupada `fm8634` oluyordu — model için iki ayrı takım, dolayısıyla
    # kupadaki Elo'su lig formundan kopuk 1500'den başlıyordu. Artık her
    # yarışmada deneniyor; karşılığı olmayan takım (Süper Lig, yabancı
    # kulüpler) kendi `fm` kimliğinde kalıyor, yani bu kayıpsız.
    if True:
        entries = crosswalk.load()
        by_fotmob = {e["fotmob_id"]: (us_id, e["understat_name"])
                     for us_id, e in entries.items()}
        for side in ("home", "away"):
            ids, names = [], []
            for team_id, name in zip(df[f"{side}_id"], df[f"{side}_team"]):
                found = by_fotmob.get(str(team_id).removeprefix("fm"))
                if str(team_id).startswith("fm") and found:
                    ids.append(found[0])
                    names.append(found[1])
                else:
                    ids.append(team_id)
                    names.append(name)
            df[f"{side}_id"] = ids
            df[f"{side}_team"] = names

    base = (df["league"] + "-" + df["season"] + "-"
            + df["home_id"] + "-" + df["away_id"])
    # Split formatlı liglerde aynı eşleşme aynı sahada birden çok kez
    # oynanıyor (İskoçya'da 3-4 kez). Sadece takımlardan türetilen kimlik
    # o maçlarda çakışıyordu. Kaçıncı karşılaşma olduğu kronolojik sırayla
    # ekleniyor; ilk karşılaşma eksiz kalıyor ki çift devreli liglerin
    # mevcut kimlikleri değişmesin.
    order = df.groupby(base.values)["datetime"].rank(method="first").astype(int)
    df["match_id"] = base.where(order == 1, base + "-" + order.astype(str))
    return df


def _skip_archived(league: str, season: str) -> bool:
    """Biten sezonlar bir daha değişmiyor; dosyası varsa yeniden çekilmiyor.

    Bu olmadan her koşuda 13 sezon × 6 lig indirilirdi: hem yavaş hem
    kaynağa gereksiz yük.
    """
    return season in ARCHIVE_SEASONS and raw_path(league, season).exists()


def ingest_understat(leagues: list[str], seasons: list[str]) -> int:
    failures = 0
    archived = 0
    for league in leagues:
        for season in seasons:
            if _skip_archived(league, season):
                archived += 1
                continue
            label = f"{league} {season_label(season)}"
            understat_unavailable = False
            try:
                df = understat.fetch_league_season(league, season)
            except understat.UnderstatUnavailableError as exc:
                print(f"  ! {label:24s} Understat erişilemiyor, FotMob yedeği "
                      f"deneniyor ({exc})")
                df = None
                understat_unavailable = True
            except understat.UnderstatError as exc:
                print(f"  ✗ {label:24s} {exc}")
                failures += 1
                continue

            source = "Understat"
            if df is None or df.empty:
                # Understat sezon başında fikstürü geç yayınlayabiliyor
                # (Bundesliga 26/27 böyleydi). Oynanmamış maçlarda xG zaten
                # yok, dolayısıyla FotMob'dan gelen fikstür hiçbir şey
                # kaybettirmiyor; Understat yayınlayınca devralıyor.
                try:
                    df = fotmob.fetch_league_season(league, season)
                    source = "FotMob (yedek)"
                except Exception as exc:
                    if understat_unavailable:
                        print(f"  ✗ {label:24s} Understat ve FotMob yedeği "
                              f"başarısız ({type(exc).__name__}: {exc})")
                        failures += 1
                    else:
                        print(f"  · {label:24s} fikstür yok, yedek kaynak da "
                              f"başarısız ({type(exc).__name__})")
                    continue
                if df.empty:
                    if understat_unavailable:
                        print(f"  ✗ {label:24s} Understat erişilemiyor ve "
                              "FotMob yedeğinde fikstür yok")
                        failures += 1
                    else:
                        print(f"  · {label:24s} fikstür henüz yayınlanmamış, atlandı")
                    continue

            df = canonicalise(df, league)
            played = int(df["is_result"].sum())
            with_xg = int(df["has_xg"].sum())
            _write_atomic(df, raw_path(league, season))
            print(
                f"  ✓ {label:24s} {len(df):3d} maç  "
                f"({played:3d} oynanmış, {with_xg:3d} xG'li)"
                + ("" if source == "Understat" else f"  [{source}]")
            )
    if archived:
        print(f"  · {archived} arşiv sezonu yerinde, yeniden çekilmedi")
    return failures


def ingest_fotmob(leagues: list[str], seasons: list[str]) -> int:
    """FotMob — Understat kapsamı dışındaki ligler.

    Çekim başarısızsa diskteki mevcut dosya korunuyor ve bu bir hata değil
    "tazelenemedi" olarak sayılıyor: tek bir ligin erişim sorunu bütün
    gecelik akışı durdurmamalı.
    """
    failures = 0
    archived = 0
    for league in leagues:
        for season in seasons:
            if _skip_archived(league, season):
                archived += 1
                continue
            label = f"{league} {season_label(season)}"
            path = raw_path(league, season)
            try:
                df = fotmob.fetch_league_season(league, season)
            except Exception as exc:
                if path.exists():
                    print(f"  ! {label:24s} tazelenemedi, mevcut veri korundu "
                          f"({type(exc).__name__}: {exc})")
                else:
                    print(f"  ✗ {label:24s} {type(exc).__name__}: {exc}")
                    failures += 1
                continue

            if df.empty:
                print(f"  · {label:24s} sezon henüz açılmamış, atlandı")
                continue

            df = canonicalise(df, league)
            teams = len(set(df["home_id"]) | set(df["away_id"]))
            played = int(df["is_result"].sum())
            _write_atomic(df, path)
            print(f"  ✓ {label:24s} {len(df):3d} maç, {teams:2d} takım  "
                  f"({played:3d} oynanmış, xG yok)")
            time.sleep(1.0)
    if archived:
        print(f"  · {archived} arşiv sezonu yerinde, yeniden çekilmedi")
    return failures


def ingest_national(leagues: list[str]) -> int:
    """Milli takım yarışmaları — yıl bazlı sezonlarla FotMob'dan çeker.

    Kulüp liglerinden farkı: sezon parametresi "2024/2025" yerine "2024" gibi
    tek yıl. Arşiv mantığı aynı: mevcut dosya varsa yeniden çekilmiyor.
    """
    from pipeline.config import INTERNATIONAL_SEASONS
    failures = 0
    archived = 0
    for league in leagues:
        years = INTERNATIONAL_SEASONS.get(league, [])
        for year in years:
            path = raw_path(league, year)
            is_latest = (year == years[-1])
            if path.exists() and not is_latest:
                archived += 1
                continue
            label = f"{league} {year}"
            try:
                df = fotmob.fetch_international_season(league, year)
            except Exception as exc:
                if path.exists():
                    print(f"  ! {label:24s} tazelenemedi, mevcut veri korundu "
                          f"({type(exc).__name__}: {exc})")
                else:
                    print(f"  ✗ {label:24s} {type(exc).__name__}: {exc}")
                continue

            if df.empty:
                print(f"  · {label:24s} turnuva henüz açılmamış veya verisi yok, atlandı")
                continue

            df = canonicalise(df, league)
            teams = len(set(df["home_id"]) | set(df["away_id"]))
            played = int(df["is_result"].sum())
            _write_atomic(df, path)
            print(f"  ✓ {label:24s} {len(df):3d} maç, {teams:2d} takım  "
                  f"({played:3d} oynanmış, xG yok)")
            import time; time.sleep(1.0)
    if archived:
        print(f"  · {archived} turnuva yılı yerinde, yeniden çekilmedi")
    return failures


def main() -> int:
    parser = argparse.ArgumentParser(description="Ham maç verisini çeker")
    parser.add_argument("--leagues", nargs="*", default=None,
                        help="varsayılan: yapılandırmadaki bütün ligler")
    parser.add_argument("--seasons", nargs="*", default=None,
                        help="varsayılan: her lig için uygun sezonlar")
    args = parser.parse_args()

    wanted = set(args.leagues) if args.leagues else None
    us = [l for l in UNDERSTAT_LEAGUES if wanted is None or l in wanted]
    fm = [l for l in FOTMOB_PRIMARY_LEAGUES if wanted is None or l in wanted]
    nt = [l for l in NATIONAL_LEAGUES if wanted is None or l in wanted]

    failures = 0
    if us:
        print(f"Understat → {RAW_DIR}")
        failures += ingest_understat(us, args.seasons or SEASONS)
    if fm:
        print(f"\nFotMob → {RAW_DIR}")
        # Avrupa kupaları ve besleyici ligler FotMob'da 2021/22'ye kadar var;
        # daha eskisini istemek her koşuda boşa istek demek.
        for league in fm:
            failures += ingest_fotmob([league],
                                      args.seasons or seasons_for(league))
    if nt:
        print(f"\nFotMob (Milli Takımlar) → {RAW_DIR}")
        failures += ingest_national(nt)

    if failures:
        print(f"\n{failures} lig-sezon çekilemedi.")
        return 1
    print("\nGiriş tamam.")
    return 0


if __name__ == "__main__":
    sys.exit(main())

>>>>>>> 6d97664 (Eski veri kaynaklarına geri dön)
