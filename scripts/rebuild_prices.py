#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Rolling 60-month sale/rent re-aggregation for website/data.json.

What it does
------------
1. Downloads (or reuses cached) Seoul open-data transaction sources:
   - 매매: OA-21275 CSV (최근 3년) + 국토교통부 조건별 자료제공 연도별 CSV(과거분)
   - 전월세: OA-21276 현재 CSV + 2021~2025 ZIP 보관본
2. Builds a conservative apartment-name matcher:
   - 기존 375곳: data/name_mapping_375.json (검증된 별칭, verification 원본에서 복사)
   - 추가 366곳: OA-15818 단지명/도로명 원본명 + 정규화 별칭(동일 법정동·유일 후보만)
3. Re-aggregates the latest 60 COMPLETE calendar months ending at the latest
   complete month in the downloaded data (e.g. data through 2026-12-03 ->
   2021-12-01 ~ 2026-11-30, current period 2026-09~2026-11).
4. Writes prices.sale / prices.rent for every apartment and refreshes meta.

Honesty rules
-------------
- No synthetic prices. Unmatched / no-transaction apartments stay null.
- Cross-source duplicate fingerprints (sale: Seoul sheet + MOLIT history;
  rent: ZIP archives + current CSV) are collapsed to the maximum
  observation count seen in any single source; within-source repeats are kept.
- The last month can be under-reported because of reporting lag. This is written
  into meta.limitations and the UI note.
- The partial month after the last complete month (e.g. 2026-12-01~03) is counted
  in the audit but excluded from the monthly buckets.

Usage
-----
  python3 scripts/rebuild_prices.py --download
  python3 scripts/rebuild_prices.py --site website/data.json --data-dir data/raw
  python3 scripts/rebuild_prices.py --window-end 2026-11 --snapshot-date 2026-12-03
  python3 scripts/rebuild_prices.py --months 60   # default; rolling window length
"""

from __future__ import annotations

import argparse
import collections
import csv
import hashlib
import json
import os
import re
import statistics
import sys
import time
import urllib.parse
import urllib.request
import zipfile
from datetime import date, datetime, timedelta
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_SITE = ROOT / "website" / "data.json"
DEFAULT_DATA_DIR = ROOT / "data" / "raw"
DEFAULT_MAPPING = ROOT / "data" / "name_mapping_375.json"
LEGACY_MAPPING = ROOT / "verification" / "reports" / "selection" / "name_mapping_375.json"

SALE_URL = "https://datafile.seoul.go.kr/bigfile/iot/sheet/csv/download.do?srvType=S&infId=OA-21275&serviceKind=1"
RENT_URL = "https://datafile.seoul.go.kr/bigfile/iot/sheet/csv/download.do?srvType=S&infId=OA-21276&serviceKind=1"
RENT_ZIP_URL = "https://datafile.seoul.go.kr/bigfile/iot/inf/nio_download.do?&useCache=false"
# OA-21276 연도별 ZIP seq (data.seoul.go.kr 파일목록 기준: 2021=34, 2022=36, 2023=38, 2024=39, 2025=40)
RENT_ARCHIVE_SEQS = {"2021": "34", "2022": "36", "2023": "38", "2024": "39", "2025": "40"}
RENT_ARCHIVE_YEARS = ("2021", "2022", "2023", "2024", "2025")
REFERER = "https://data.seoul.go.kr/dataList/OA-21276/S/1/datasetView.do"
UA = "Mozilla/5.0 (compatible; SeoulFamilyHomeCompass/5.0; +https://github.com/daly-star-max/seoul-family-home-compass)"
DEFAULT_WINDOW_MONTHS = 60

# 국토교통부 실거래가공개시스템 조건별 자료제공 (과거 매매 보강용)
MOLIT_XLS_PAGE = "https://rt.molit.go.kr/pt/xls/xls.do?mobileAt="
MOLIT_SIDO_CODE = "11000"  # 서울특별시
MOLIT_MIN_COVERAGE_ROWS = 500  # 서울시 매매 시트의 실질 커버리지 시작월 판정 임계값

AREAS = ("59", "84", "114")
AREA_LABEL = {
    "59": {"areaRange": "[59,60)㎡", "referencePyeong": "24평형 참고"},
    "84": {"areaRange": "[84,85)㎡", "referencePyeong": "34평형 참고"},
    "114": {"areaRange": "[114,115)㎡", "referencePyeong": "44평형 참고"},
}
AREA_BASIS = {
    "59": "매매 원문 건물면적·전세 원문 임대면적의 [59,60)㎡ 구간",
    "84": "매매 원문 건물면적·전세 원문 임대면적의 [84,85)㎡ 구간",
    "114": "매매 원문 건물면적·전세 원문 임대면적의 [114,115)㎡ 구간",
}
RENT_ISSUE = ("변화율 비교 양끝 분기에 동일 관측필드 반복이 있으며 거래 식별키가 없어 "
              "독립 계약 여부를 판별할 수 없어 표시 보류")
SALE_ISSUE = "비교 양끝분기 동일 관측필드 반복으로 표시 보류"
OBS_UNIT = "신고행 수·독립 계약 수 미보증"


def no_data_issue(months) -> str:
    return f"해당 {len(months)}개월 실거래 없음 또는 원자료 명칭 미연결"


# ---------------------------------------------------------------------------
# small helpers
# ---------------------------------------------------------------------------

def log(msg: str) -> None:
    print(msg, flush=True)


def month_iter(start: str, end: str):
    """Yield YYYY-MM from start to end inclusive."""
    y, m = map(int, start.split("-"))
    ey, em = map(int, end.split("-"))
    while (y, m) <= (ey, em):
        yield f"{y:04d}-{m:02d}"
        m += 1
        if m > 12:
            y += 1
            m = 1


def month_add(month: str, delta: int) -> str:
    y, m = map(int, month.split("-"))
    total = y * 12 + (m - 1) + delta
    return f"{total // 12:04d}-{total % 12 + 1:02d}"


def month_end(month: str) -> str:
    y, m = map(int, month.split("-"))
    if m == 12:
        nxt = date(y + 1, 1, 1)
    else:
        nxt = date(y, m + 1, 1)
    return (nxt - timedelta(days=1)).isoformat()


def period_label(months) -> str:
    return f"{months[0]}~{months[-1]}"


def compact(d: str) -> str:
    return d.replace("-", "")


def load_json(path: Path):
    return json.loads(path.read_text(encoding="utf-8"))


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as fh:
        for chunk in iter(lambda: fh.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def norm_name(s: str) -> str:
    """Conservative Korean apartment-name normalisation for alias matching."""
    s = s or ""
    s = s.replace("e편한", "이편한").replace("E편한", "이편한")
    s = re.sub(r"\([^)]*\)", "", s)
    s = re.sub(r"\[[^\]]*\]", "", s)
    s = re.sub(r"[^0-9A-Za-z가-힣]", "", s)
    s = re.sub(r"(아파트|주상복합|오피스텔|단지)$", "", s)
    return s


def lot_norm(v) -> str:
    s = str(v or "").strip()
    try:
        return str(int(s))
    except (TypeError, ValueError):
        return s


def num_norm(v, nd: int = 6) -> str:
    try:
        return f"{float(v):.{nd}f}"
    except (TypeError, ValueError):
        return str(v or "").strip()


def fget(row, *names, default=""):
    for n in names:
        if n in row and row[n] is not None:
            return row[n]
    return default


def median(values):
    vals = [v for v in values if v is not None]
    return round(statistics.median(vals), 4) if vals else None


# ---------------------------------------------------------------------------
# downloads
# ---------------------------------------------------------------------------

def _download(url: str, out: Path, data: bytes | None = None, timeout: int = 600, referer: str | None = None) -> None:
    out.parent.mkdir(parents=True, exist_ok=True)
    tmp = out.with_name(out.name + ".part")
    headers = {"User-Agent": UA, "Referer": referer or REFERER, "Accept": "*/*"}
    if data is not None:
        headers["Content-Type"] = "application/x-www-form-urlencoded"
    log(f"  ↓ {url} -> {out.name}")
    req = urllib.request.Request(url, data=data, headers=headers)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp, tmp.open("wb") as fh:
            while True:
                chunk = resp.read(1024 * 1024)
                if not chunk:
                    break
                fh.write(chunk)
        if tmp.stat().st_size < 1024:
            raise RuntimeError(f"downloaded file too small: {tmp.stat().st_size} bytes")
        tmp.replace(out)
    finally:
        if tmp.exists():
            tmp.unlink()
    log(f"    saved {out.stat().st_size:,} bytes")


MIN_BYTES = {"sale": 10_000_000, "rent2026": 10_000_000}
MIN_BYTES_CSV = {}


def csv_encoding(path: Path) -> str:
    """연도별 보관본마다 인코딩이 다르다(2021~2023 ZIP은 UTF-8, 나머지는 CP949)."""
    try:
        head = path.open("rb").read(8192)
    except OSError:
        return "cp949"
    for enc in ("utf-8-sig", "cp949"):
        try:
            if "계약일" in head.decode(enc, errors="ignore"):
                return enc
        except (UnicodeDecodeError, LookupError):
            continue
    return "cp949"


def ensure_sources(data_dir: Path, download: bool) -> dict:
    data_dir.mkdir(parents=True, exist_ok=True)
    paths = {
        "sale": data_dir / "sale_OA-21275.csv",
        "rent2026": data_dir / "rent_OA-21276.csv",
    }
    for year in RENT_ARCHIVE_YEARS:
        paths[f"rent{year}zip"] = data_dir / f"rent_{year}.zip"
        paths[f"rent{year}"] = data_dir / f"rent_{year}.csv"

    for key, p in paths.items():
        if p.exists():
            need = MIN_BYTES.get(key, 1_000_000 if key.endswith("zip") else 0)
            if need and p.stat().st_size < need:
                log(f"  ! removing undersized {p.name} ({p.stat().st_size:,} bytes)")
                p.unlink()

    if not paths["sale"].exists():
        if not download:
            raise SystemExit(f"missing {paths['sale']}; rerun with --download")
        _download(SALE_URL, paths["sale"])

    if not paths["rent2026"].exists():
        if not download:
            raise SystemExit(f"missing {paths['rent2026']}; rerun with --download")
        _download(RENT_URL, paths["rent2026"])

    for year in RENT_ARCHIVE_YEARS:
        zpath = paths[f"rent{year}zip"]
        csvpath = paths[f"rent{year}"]
        seq = RENT_ARCHIVE_SEQS[year]
        if not csvpath.exists():
            if not zpath.exists():
                if not download:
                    raise SystemExit(f"missing {csvpath} / {zpath}; rerun with --download")
                body = urllib.parse.urlencode({
                    "infId": "OA-21276", "seqNo": "", "seq": seq, "infSeq": "3",
                }).encode()
                _download(RENT_ZIP_URL, zpath, data=body)
            log(f"  ⇩ unzip {zpath.name}")
            tmp_csv = csvpath.with_name(csvpath.name + ".part")
            with zipfile.ZipFile(zpath) as zf:
                infos = [i for i in zf.infolist() if not i.is_dir()]
                info = next((i for i in infos if i.filename.lower().endswith(".csv")),
                            max(infos, key=lambda i: i.file_size))
                with zf.open(info) as src, tmp_csv.open("wb") as dst:
                    while True:
                        chunk = src.read(1024 * 1024)
                        if not chunk:
                            break
                        dst.write(chunk)
            if tmp_csv.stat().st_size < 10_000_000:
                tmp_csv.unlink()
                raise RuntimeError(f"extracted CSV too small: {csvpath.name}")
            tmp_csv.replace(csvpath)
            log(f"    extracted {csvpath.name} {csvpath.stat().st_size:,} bytes")

    for k, p in paths.items():
        if not p.exists():
            raise SystemExit(f"source not ready: {k} -> {p}")
        log(f"  source {k:12s} {p.name:24s} {p.stat().st_size:>12,} bytes")
    return paths


def scan_month_counts(path: Path) -> collections.Counter:
    """계약일 기준 월별 행수 (서울 매매 시트의 실질 커버리지 시작월 판정용)."""
    counts = collections.Counter()
    with path.open(encoding=csv_encoding(path), newline="", errors="replace") as fh:
        for row in csv.DictReader(fh):
            d = (row.get("계약일") or "").strip()
            if len(d) >= 6 and d[:6].isdigit():
                counts[d[:6]] += 1
    return counts


def seoul_sale_coverage_start(path: Path) -> str:
    """행수가 임계값 이상인 첫 달을 서울시 매매 시트의 실질 시작월로 본다."""
    counts = scan_month_counts(path)
    for month in sorted(counts):
        if counts[month] >= MOLIT_MIN_COVERAGE_ROWS:
            return month
    return sorted(counts)[0] if counts else ""


def ensure_molit_sale(data_dir: Path, years, download: bool) -> dict:
    """국토교통부 조건별 자료제공에서 서울 아파트 매매 연도별 CSV를 받는다.

    서울시 OA-21275 시트는 최근 3년만 보유하므로, 그 이전 기간은
    rt.molit.go.kr 조건별 자료제공(시도=서울, 최대 1년 단위)으로 보강한다.
    """
    years = sorted({int(y) for y in years})
    out_paths = {}
    if not years:
        return out_paths
    data_dir.mkdir(parents=True, exist_ok=True)
    for year in years:
        p = data_dir / f"sale_molit_{year}.csv"
        if p.exists() and p.stat().st_size >= 100_000:
            out_paths[year] = p
    missing = [y for y in years if y not in out_paths]
    if not missing:
        for y, p in out_paths.items():
            log(f"  source saleMolit{y:<8d} {p.name:24s} {p.stat().st_size:>12,} bytes (cached)")
        return out_paths
    if not download:
        raise SystemExit(f"missing MOLIT sale history for {missing}; rerun with --download")

    import http.cookiejar as _cjar
    cj = _cjar.CookieJar()
    opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(cj))
    molit_headers = {"User-Agent": UA, "Referer": MOLIT_XLS_PAGE, "Accept": "*/*"}

    def _req(url, data=None, timeout=900):
        r = urllib.request.Request(url, data=data, headers=molit_headers,
                                   method="POST" if data is not None else "GET")
        with opener.open(r, timeout=timeout) as resp:
            return resp.read()

    page = _req(MOLIT_XLS_PAGE).decode("utf-8", "replace")
    m = re.search(r"jsessionid=([A-Za-z0-9._-]+)", page)
    jsid = m.group(1) if m else ""
    suffix = f";jsessionid={jsid}" if jsid else ""

    for year in missing:
        form = {
            "srhThingNo": "A", "srhDelngSecd": "1", "srhAddrGbn": "1", "srhLfstsSecd": "1",
            "sidoNm": "서울특별시", "sggNm": "전체", "emdNm": "전체", "loadNm": "전체",
            "areaNm": "전체", "hsmpNm": "전체", "mobileAt": "",
            "srhFromDt": f"{year}-01-01", "srhToDt": f"{year}-12-31",
            "srhNewRonSecd": "", "srhSidoCd": MOLIT_SIDO_CODE, "srhSggCd": "",
            "srhEmdCd": "", "srhRoadNm": "", "srhLoadCd": "", "srhHsmpCd": "",
            "srhArea": "", "srhLrArea": "", "srhFromAmount": "", "srhToAmount": "",
        }
        data = urllib.parse.urlencode(form).encode()
        check = _req(f"https://rt.molit.go.kr/pt/xls/ptXlsDownDataCheck.do{suffix}", data=data).decode("utf-8", "replace")
        cnt_match = re.search(r'"cnt"\s*:\s*(\d+)', check)
        cnt = int(cnt_match.group(1)) if cnt_match else 0
        if cnt == 0:
            raise RuntimeError(f"MOLIT sale {year}: no rows (check response: {check[:200]!r})")
        log(f"  ↓ MOLIT sale {year} ({cnt:,} rows expected)")
        blob = _req(f"https://rt.molit.go.kr/pt/xls/ptXlsCSVDown.do{suffix}", data=data)
        if len(blob) < 100_000 or "단지명" not in blob[:20000].decode("cp949", "replace"):
            raise RuntimeError(f"MOLIT sale {year}: unexpected response ({len(blob)} bytes)")
        p = data_dir / f"sale_molit_{year}.csv"
        tmp = p.with_name(p.name + ".part")
        tmp.write_bytes(blob)
        tmp.replace(p)
        out_paths[year] = p
        log(f"    saved {p.name} {p.stat().st_size:,} bytes")
    return out_paths


def scan_max_date(path: Path, date_fields=("계약일",)) -> str:
    """Return max compact YYYYMMDD contract date from a CSV."""
    best = ""
    with path.open(encoding=csv_encoding(path), newline="", errors="replace") as fh:
        reader = csv.DictReader(fh)
        for row in reader:
            for f in date_fields:
                d = (row.get(f) or "").strip()
                if len(d) == 8 and d.isdigit() and d > best:
                    best = d
    return best


# ---------------------------------------------------------------------------
# apartment matcher
# ---------------------------------------------------------------------------

class Matcher:
    def __init__(self, apartments, mapping_path: Path | None, enable_fuzzy: bool = False):
        self.aps = apartments
        self.by_id = {a["id"]: a for a in apartments}
        self.enable_fuzzy = enable_fuzzy
        self.exact: dict[tuple, str] = {}
        self.norm_unique: dict[tuple, str] = {}
        self.norm_candidates: dict[tuple, set] = collections.defaultdict(set)
        self.fuzzy_pool: dict[tuple, list[tuple[str, str]]] = collections.defaultdict(list)
        self.cache: dict[tuple, tuple[str | None, str]] = {}
        self.fuzzy_log = []
        self._build(mapping_path)

    def _add_exact(self, district, dong, name, aid):
        if not name:
            return
        key = (district, dong, name)
        prev = self.exact.get(key)
        if prev and prev != aid:
            # ambiguous exact key -> never guess
            self.exact.pop(key, None)
            self.norm_candidates[(district, dong, norm_name(name))].add(prev)
            self.norm_candidates[(district, dong, norm_name(name))].add(aid)
            return
        self.exact[key] = aid
        self.norm_candidates[(district, dong, norm_name(name))].add(aid)

    def _build(self, mapping_path):
        # verified 375 aliases first
        if mapping_path and mapping_path.exists():
            mapping = load_json(mapping_path)
            for aid, v in mapping.items():
                if aid not in self.by_id:
                    continue
                for n in v.get("names", []):
                    self._add_exact(v["district"], v["dong"], n, aid)

        for a in self.aps:
            aid = a["id"]
            names = {a.get("name"), a.get("sourceMasterName")}
            names |= set(a.get("transactionNames") or [])
            for n in names:
                if n:
                    self._add_exact(a["district"], a["dong"], n, aid)

        # unique normalised keys only
        for key, ids in self.norm_candidates.items():
            if len(ids) == 1:
                self.norm_unique[key] = next(iter(ids))

        # fuzzy pool is restricted to apartments added from the OA-15818 master
        for a in self.aps:
            if not a.get("addedFromRawMaster"):
                continue
            nn = norm_name(a.get("name"))
            if len(nn) >= 4:
                self.fuzzy_pool[(a["district"], a["dong"])].append((nn, a["id"]))

    def match(self, district: str, dong: str, name: str):
        key = (district, dong, name)
        if key in self.cache:
            return self.cache[key]
        district = (district or "").strip()
        dong = (dong or "").strip()
        name = (name or "").strip()

        aid = self.exact.get(key)
        if aid:
            self.cache[key] = (aid, "exact")
            return self.cache[key]

        nk = (district, dong, norm_name(name))
        aid = self.norm_unique.get(nk)
        if aid:
            self.cache[key] = (aid, "norm")
            return self.cache[key]

        nn = norm_name(name)
        cands = set()
        methods = {}
        if self.enable_fuzzy and len(nn) >= 4:
            for an, aid2 in self.fuzzy_pool.get((district, dong), []):
                if not an or len(an) < 4:
                    continue
                if an == nn:
                    cands.add(aid2)
                    methods[aid2] = "fuzzy-eq"
                elif (an in nn or nn in an) and abs(len(an) - len(nn)) <= 4:
                    cands.add(aid2)
                    methods[aid2] = "fuzzy-contains"
        if len(cands) == 1:
            aid = next(iter(cands))
            self.cache[key] = (aid, methods[aid])
            if methods[aid].startswith("fuzzy"):
                self.fuzzy_log.append({
                    "district": district, "dong": dong,
                    "transactionName": name,
                    "apartmentId": aid,
                    "apartmentName": self.by_id[aid].get("name"),
                    "method": methods[aid],
                })
            return self.cache[key]

        self.cache[key] = (None, "unmatched")
        return self.cache[key]


# ---------------------------------------------------------------------------
# aggregation
# ---------------------------------------------------------------------------

def sale_summary(rows, months, current_months):
    by_month = collections.defaultdict(list)
    for r in rows:
        by_month[r["month"]].append(r)

    aid = rows[0]["aid"]
    band = rows[0]["band"]

    rep = collections.defaultdict(list)
    for r in rows:
        rep[(r["aid"], r["area"], r["date"], r["price"], r["floor"], r["name"])].append(r)
    repeat_rows = collections.Counter()
    repeat_groups = collections.Counter()
    for key, rr in rep.items():
        if len(rr) > 1:
            t = rr[0]
            mk = (t["aid"], t["band"], t["month"])
            repeat_rows[mk] += len(rr)
            repeat_groups[mk] += 1

    series = []
    for m in months:
        rs = by_month.get(m, [])
        series.append({
            "month": m,
            "median": median([r["price"] for r in rs]),
            "n": len(rs),
            "observedRepeatRows": repeat_rows[(aid, band, m)],
            "observedRepeatGroups": repeat_groups[(aid, band, m)],
        })

    def med(rs):
        return median([r["price"] for r in rs])

    changes = {}
    view_specs = [("12", months[-12:-9]), ("24", months[-24:-21])]
    if len(months) > 24:
        view_specs.append((str(len(months)), months[:3]))
    for view, start_months in view_specs:
        first = [r for r in rows if r["month"] in start_months]
        last = [r for r in rows if r["month"] in current_months]
        repeated = any(repeat_rows[(aid, band, m)] > 0
                       for m in list(start_months) + list(current_months))
        first_med, last_med = med(first), med(last)
        pct = (round((last_med / first_med - 1) * 100, 2)
               if first_med and last_med and len(first) >= 3 and len(last) >= 3 and not repeated
               else None)
        changes[view] = {
            "pct": pct,
            "startMedian": first_med,
            "startN": len(first),
            "endMedian": last_med,
            "endN": len(last),
            "startPeriod": period_label(start_months),
            "endPeriod": period_label(current_months),
            "issue": SALE_ISSUE if repeated else None,
            "minimumN": 3,
            "basis": "시작3개월과마지막3개월개별거래중앙값비교; 월중앙값재중앙값아님",
        }
        if repeated:
            raw = (round((last_med / first_med - 1) * 100, 2)
                   if first_med and last_med and len(first) >= 3 and len(last) >= 3 else None)
            if raw is not None:
                changes[view]["reportedBeforeHoldPct"] = raw

    last = [r for r in rows if r["month"] in current_months]
    current_med = med(last)
    return {
        "current": current_med,
        "currentN": len(last),
        "currentPeriod": period_label(current_months),
        "series": series,
        "changes": changes,
        "basis": "해제·분양권·입주권 제외 실거래",
        "contractCounts": None,
        "rentalEligibilityNote": None,
        "observationUnit": OBS_UNIT,
        "repeatQuality": {
            "repeatedObservedFieldRows": sum(repeat_rows.values()),
            "identicalObservedFieldGroups": sum(repeat_groups.values()),
        },
        "currentRepeatQuality": {
            "repeatedObservedFieldRows": sum(repeat_rows[(aid, band, m)] for m in current_months),
        },
        "currentMin": min((r["price"] for r in last), default=None),
        "currentMax": max((r["price"] for r in last), default=None),
        "totalN": len(rows),
        "changePct": changes["24"]["pct"],
        "changePct12": changes["12"]["pct"],
        "changePct60": changes.get("60", {}).get("pct"),
        "changeIssue": changes["24"]["issue"],
        "changeIssue12": changes["12"]["issue"],
        "changeIssue60": changes.get("60", {}).get("issue"),
        "startMedian": changes["24"]["startMedian"],
        "startN": changes["24"]["startN"],
        "startMedian12": changes["12"]["startMedian"],
        "startN12": changes["12"]["startN"],
        "startMedian60": changes.get("60", {}).get("startMedian"),
        "startN60": changes.get("60", {}).get("startN", 0),
        "areaBand": band,
        "areaRange": AREA_LABEL[band]["areaRange"],
        "referencePyeong": AREA_LABEL[band]["referencePyeong"],
        "actualSupplyPyeongVerified": False,
    }


def rent_quality(rows):
    groups = collections.defaultdict(list)
    for r in rows:
        groups[r["fp"]].append(r)
    repetitions = [g for g in groups.values() if len(g) > 1]
    distinct = [g[0] for g in groups.values()]
    raw = median([r["price"] for r in rows])
    single = median([r["price"] for r in distinct])
    return {
        "rawN": len(rows),
        "identicalObservedFieldGroups": len(repetitions),
        "repeatedObservedFieldRows": sum(len(g) for g in repetitions),
        "distinctObservedFieldN": len(distinct),
        "rawMedian": raw,
        "singleObservedFieldMedian": single,
        "medianSensitivityDeltaEok": round(raw - single, 4) if raw is not None and single is not None else None,
    }


def rent_summary(rows, mode, months, current_months):
    by_month = collections.defaultdict(list)
    for r in rows:
        by_month[r["month"]].append(r)

    current = [r for r in rows if r["month"] in current_months]
    first = [r for r in rows if r["month"] in months[-24:-21]]
    first12 = [r for r in rows if r["month"] in months[-12:-9]]
    first_oldest = [r for r in rows if r["month"] in months[:3]]

    changes = {}
    endpoints = {}
    view_specs_rent = [("12", first12, months[-12:-9]), ("24", first, months[-24:-21])]
    if len(months) > 24:
        view_specs_rent.append((str(len(months)), first_oldest, months[:3]))
    for view, start, start_months in view_specs_rent:
        q1, q2 = rent_quality(start), rent_quality(current)
        raw_change = (round((median([r["price"] for r in current]) /
                             median([r["price"] for r in start]) - 1) * 100, 2)
                      if len(start) >= 3 and len(current) >= 3
                      and median([r["price"] for r in start]) and median([r["price"] for r in current])
                      else None)
        issue = RENT_ISSUE if (q1["identicalObservedFieldGroups"] or q2["identicalObservedFieldGroups"]) else None
        changes[view] = {
            "pct": None if issue else raw_change,
            "startMedian": median([r["price"] for r in start]),
            "startN": len(start),
            "endMedian": median([r["price"] for r in current]),
            "endN": len(current),
            "startPeriod": period_label(start_months),
            "endPeriod": period_label(current_months),
            "issue": issue,
            "minimumN": 3,
        }
        if issue:
            changes[view]["reportedBeforeHoldPct"] = raw_change
        endpoints[view] = {
            "start": q1, "end": q2,
            "sensitivityMethod": "동일 관측필드 1행씩만 남긴 가정과의 비교용 민감도; 실제 정제나 계약수 확정 아님",
        }

    series = []
    for m in months:
        rs = by_month.get(m, [])
        q = rent_quality(rs)
        series.append({
            "month": m,
            "median": median([r["price"] for r in rs]),
            "n": len(rs),
            "observedRepeatRows": q["repeatedObservedFieldRows"],
            "observedRepeatGroups": q["identicalObservedFieldGroups"],
            "distinctObservedFieldN": q["distinctObservedFieldN"],
        })

    basis = {
        "rent": "순수전세 신규계약",
        "rentAll": "순수전세 신규·갱신·구분미상 전체",
        "rentRenewal": "순수전세 갱신 계약 (기본 예산필터에 미사용)",
        "rentUnknown": "순수전세 구분미상 계약 (기본 예산필터에 미사용)",
    }[mode]

    out = {
        "current": median([r["price"] for r in current]),
        "currentN": len(current),
        "currentMin": min((r["price"] for r in current), default=None),
        "currentMax": max((r["price"] for r in current), default=None),
        "currentPeriod": period_label(current_months),
        "series": series,
        "changes": changes,
        "changePct": changes["24"]["pct"],
        "changePct12": changes["12"]["pct"],
        "changePct60": changes.get("60", {}).get("pct"),
        "changeNote": f"{period_label(months[-24:-21])} 대비 {period_label(current_months)} 중앙값 변화; 양쪽 각 3건 이상. 24개월 관측기간의 처음/끝 분기 비교이며 24개월 수익률·전년비가 아님.",
        "changeNote12": f"{period_label(months[-12:-9])} 대비 {period_label(current_months)} 중앙값 변화; 양쪽 각 3건 이상. 12개월 관측기간의 처음/끝 분기 비교이며 전년비가 아님.",
        "changeNote60": f"{period_label(months[:3])} 대비 {period_label(current_months)} 중앙값 변화; 양쪽 각 3건 이상. {len(months)}개월 관측기간의 처음/끝 분기 비교이며 {len(months)//12}년 수익률이 아님.",
        "startMedian": median([r["price"] for r in first]),
        "startN": len(first),
        "startMedian12": median([r["price"] for r in first12]),
        "startN12": len(first12),
        "startMedian60": median([r["price"] for r in first_oldest]),
        "startN60": len(first_oldest),
        "totalN": len(rows),
        "basis": basis,
        "contractCounts": dict(collections.Counter(r["contract"] for r in rows)),
        "rentalEligibilityNote": "원자료에 민간/공공 임대유형 및 해제 식별필드가 없어 해당 상태와 실제 매물·입주자격 별도 확인",
        "observationUnit": OBS_UNIT,
        "repeatQuality": rent_quality(rows),
        "currentRepeatQuality": rent_quality(current),
        "duplicatePolicy": "동일 관측필드의 반복이 동일 계약인지는 판별 불가. 원행을 삭제하지 않고 원자료 중앙값·신고행 수를 유지. 비교 양끝 분기에 반복이 있으면 해당 변화율 보류. 중간월 반복은 별도 표시. 연도별 보관본과 현재 CSV의 동일 관측필드는 보관본 간 최대 관측횟수로 병합.",
        "comparisonQuality24": endpoints["24"],
        "comparisonQuality12": endpoints["12"],
        "comparisonQuality60": endpoints.get("60"),
        "areaFieldNames": ["임대면적", "임대면적(㎡)"],
        "cancellationStatus": "원문 필드 없음·미확인",
        "publicPrivateRentalStatus": "원문 필드 없음·미확인",
        "areaBand": rows[0]["band"] if rows else None,
        "areaRange": AREA_LABEL.get(rows[0]["band"], {}).get("areaRange") if rows else None,
        "referencePyeong": AREA_LABEL.get(rows[0]["band"], {}).get("referencePyeong") if rows else None,
        "actualSupplyPyeongVerified": False,
    }
    for view in ("12", "24", "60"):
        if view in changes and changes[view]["issue"]:
            suffix = "12" if view == "12" else "60" if view == "60" else ""
            out["changeIssue" + suffix] = changes[view]["issue"]
            out["reportedChangePct" + suffix] = changes[view].get("reportedBeforeHoldPct")
    return out


def empty_sale(months, current_months, band):
    issue = no_data_issue(months)
    series = [{
        "month": m, "median": None, "n": 0,
        "observedRepeatRows": 0, "observedRepeatGroups": 0,
    } for m in months]
    change = {
        "pct": None, "startMedian": None, "startN": 0, "endMedian": None, "endN": 0,
        "startPeriod": "", "endPeriod": period_label(current_months),
        "issue": issue, "minimumN": 3,
        "basis": "시작3개월과마지막3개월개별거래중앙값비교; 월중앙값재중앙값아님",
    }
    changes = {"12": dict(change), "24": dict(change)}
    if len(months) > 24:
        changes[str(len(months))] = dict(change)
    return {
        "current": None, "currentN": 0, "currentPeriod": period_label(current_months),
        "series": series, "changes": changes,
        "basis": "해제·분양권·입주권 제외 실거래",
        "contractCounts": None, "rentalEligibilityNote": None, "observationUnit": OBS_UNIT,
        "repeatQuality": {"repeatedObservedFieldRows": 0, "identicalObservedFieldGroups": 0},
        "currentRepeatQuality": {"repeatedObservedFieldRows": 0},
        "currentMin": None, "currentMax": None, "totalN": 0,
        "changePct": None, "changePct12": None, "changePct60": None,
        "changeIssue": issue, "changeIssue12": issue, "changeIssue60": issue,
        "startMedian": None, "startN": 0, "startMedian12": None, "startN12": 0,
        "startMedian60": None, "startN60": 0,
        "areaBand": band, "areaRange": AREA_LABEL[band]["areaRange"],
        "referencePyeong": AREA_LABEL[band]["referencePyeong"],
        "actualSupplyPyeongVerified": False,
    }


def empty_rent(months, current_months, band):
    issue = no_data_issue(months)
    series = [{
        "month": m, "median": None, "n": 0,
        "observedRepeatRows": 0, "observedRepeatGroups": 0,
        "distinctObservedFieldN": 0,
    } for m in months]
    change = {
        "pct": None, "startMedian": None, "startN": 0, "endMedian": None, "endN": 0,
        "startPeriod": "", "endPeriod": period_label(current_months),
        "issue": issue, "minimumN": 3,
    }
    changes = {"12": dict(change), "24": dict(change)}
    if len(months) > 24:
        changes[str(len(months))] = dict(change)
    return {
        "current": None, "currentN": 0, "currentPeriod": period_label(current_months),
        "series": series, "changes": changes,
        "changePct": None, "changePct12": None, "changePct60": None,
        "changeIssue": issue, "changeIssue12": issue, "changeIssue60": issue,
        "startMedian": None, "startN": 0, "startMedian12": None, "startN12": 0,
        "startMedian60": None, "startN60": 0,
        "totalN": 0, "basis": "순수전세 신규계약",
        "contractCounts": {}, "rentalEligibilityNote": None, "observationUnit": OBS_UNIT,
        "repeatQuality": {
            "rawN": 0, "identicalObservedFieldGroups": 0, "repeatedObservedFieldRows": 0,
            "distinctObservedFieldN": 0, "rawMedian": None,
            "singleObservedFieldMedian": None, "medianSensitivityDeltaEok": None,
        },
        "currentRepeatQuality": {
            "rawN": 0, "identicalObservedFieldGroups": 0, "repeatedObservedFieldRows": 0,
            "distinctObservedFieldN": 0, "rawMedian": None,
            "singleObservedFieldMedian": None, "medianSensitivityDeltaEok": None,
        },
        "areaBand": band, "areaRange": AREA_LABEL[band]["areaRange"],
        "referencePyeong": AREA_LABEL[band]["referencePyeong"],
        "actualSupplyPyeongVerified": False,
    }


# ---------------------------------------------------------------------------
# main
# ---------------------------------------------------------------------------

def main():
    ap = argparse.ArgumentParser(description="Rolling sale/rent re-aggregation (default 60 months)")
    ap.add_argument("--site", default=str(DEFAULT_SITE))
    ap.add_argument("--data-dir", default=str(DEFAULT_DATA_DIR))
    ap.add_argument("--download", action="store_true", help="download missing raw sources")
    ap.add_argument("--months", type=int, default=DEFAULT_WINDOW_MONTHS, help="rolling window length in complete months (default 60)")
    ap.add_argument("--window-end", default=None, help="YYYY-MM; default = latest complete month in data")
    ap.add_argument("--snapshot-date", default=None, help="YYYY-MM-DD; default = max contract date in data")
    ap.add_argument("--mapping", default=str(DEFAULT_MAPPING))
    ap.add_argument("--fuzzy", action="store_true", help="enable fuzzy name matching for added apartments (off by default; risk of false links)")
    ap.add_argument("--dry-run", action="store_true", help="do not write data.json")
    args = ap.parse_args()

    t0 = time.time()
    site_path = Path(args.site)
    data_dir = Path(args.data_dir)

    log("=" * 72)
    log(f"서울 가족 이사 나침반 · 최근 {args.months}개월 실거래 재집계")
    log("=" * 72)
    log("[1/5] 원자료 준비")
    paths = ensure_sources(data_dir, args.download)

    log(f"[2/5] 기준일·{args.months}개월 창 결정")
    max_sale = scan_max_date(paths["sale"])
    max_rent = max(
        scan_max_date(paths[f"rent{y}"]) for y in RENT_ARCHIVE_YEARS
    )
    max_rent = max(max_rent, scan_max_date(paths["rent2026"]))
    max_date = max(max_sale, max_rent)
    if not max_date:
        raise SystemExit("원자료에서 계약일을 찾지 못했습니다.")

    snapshot_date = args.snapshot_date or f"{max_date[:4]}-{max_date[4:6]}-{max_date[6:8]}"
    if args.window_end:
        end_month = args.window_end
    else:
        # latest complete calendar month before the snapshot date
        y, m, d = int(snapshot_date[:4]), int(snapshot_date[5:7]), int(snapshot_date[8:10])
        if d == int(month_end(f"{y:04d}-{m:02d}")[8:10]):
            end_month = f"{y:04d}-{m:02d}"
        else:
            end_month = month_add(f"{y:04d}-{m:02d}", -1)
    start_month = month_add(end_month, -(args.months - 1))
    months = list(month_iter(start_month, end_month))
    current_months = months[-3:]
    window_start = f"{months[0]}-01"
    window_end = month_end(months[-1])
    start_compact, end_compact = compact(window_start), compact(window_end)
    log(f"  snapshot={snapshot_date}  maxSale={max_sale}  maxRent={max_rent}")
    log(f"  window  ={window_start} ~ {window_end}  ({len(months)}개월)")
    log(f"  current ={period_label(current_months)}")

    # 서울시 매매 시트가 커버하지 않는 과거 월은 국토교통부 조건별 자료로 보강한다.
    sale_coverage_start = seoul_sale_coverage_start(paths["sale"])
    molit_months = [m for m in months if sale_coverage_start and m < sale_coverage_start]
    molit_years = sorted({int(m[:4]) for m in molit_months})
    log(f"  seoulSaleCoverageStart={sale_coverage_start}  molitHistoryYears={molit_years}")
    molit_paths = ensure_molit_sale(data_dir, molit_years, args.download)

    log("[3/5] 단지 명칭 연결표 구성")
    site = load_json(site_path)
    apartments = site.get("apartments") or []
    mapping_path = Path(args.mapping)
    if not mapping_path.exists() and LEGACY_MAPPING.exists():
        log(f"  mapping fallback -> {LEGACY_MAPPING}")
        mapping_path = LEGACY_MAPPING
    matcher = Matcher(apartments, mapping_path, enable_fuzzy=args.fuzzy)
    log(f"  apartments={len(apartments)}  exactKeys={len(matcher.exact)}  fuzzyPool={sum(len(v) for v in matcher.fuzzy_pool.values())}")

    # ---------------- sale ----------------
    log("[4/5] 매매 실거래 집계 (서울시 시트 + 국토교통부 과거분, 출처 간 중복 병합)")
    sc = collections.Counter()
    sc_by_source = {}
    matched_sale_names = collections.defaultdict(set)
    sale_fp_counts = collections.defaultdict(collections.Counter)
    sale_fp_row = {}

    def _sale_ingest(source_label, norm_rows):
        c = collections.Counter()
        sc_by_source[source_label] = c
        for nr in norm_rows:
            c.update(nr.pop("_counts", {}))
            if nr.get("_skip"):
                continue
            if nr["date"] > max_date:
                c["afterSnapshotIgnored"] += 1
            if not (start_compact <= nr["date"] <= end_compact):
                continue
            c["inWindow"] += 1
            c["apartment"] += 1
            if nr["cancelled"]:
                c["cancelledExcluded"] += 1
                continue
            if nr["rights"]:
                c["rightsExcluded"] += 1
                continue
            c["eligible"] += 1
            amount, area = nr["amount"], nr["area"]
            if amount is None or area is None:
                c["badNumber"] += 1
                continue
            if amount <= 0:
                c["nonpositiveAmount"] += 1
                continue
            band = next((b for b in AREAS if int(b) <= area < int(b) + 1), None)
            if not band:
                continue
            aid, how = matcher.match(nr["district"], nr["dong"], nr["name"])
            if not aid:
                c["unmatched"] += 1
                continue
            c["matched"] += 1
            c["band" + band] += 1
            matched_sale_names[aid].add(nr["name"])
            row = {
                "aid": aid, "band": band, "month": nr["date"][:4] + "-" + nr["date"][4:6],
                "date": nr["date"], "price": amount, "floor": nr["floor"],
                "name": nr["name"], "area": area,
            }
            fp = (aid, band, nr["date"], round(amount, 4), nr["name"])
            sale_fp_counts[fp][source_label] += 1
            if fp not in sale_fp_row or source_label == "seoul":
                sale_fp_row[fp] = row
        sc.update(c)

    def _seoul_sale_rows():
        with paths["sale"].open(encoding="cp949", newline="", errors="replace") as fh:
            for row in csv.DictReader(fh):
                d = (row.get("계약일") or "").strip()
                if not d:
                    yield {"_skip": True, "_counts": {}}
                    continue
                counts = {}
                if (row.get("건물용도") or "").strip() != "아파트":
                    yield {"_skip": True, "_counts": counts}
                    continue
                try:
                    amount = float(row.get("물건금액(만원)") or 0) / 10000.0
                    area = float(row.get("건물면적(㎡)") or 0)
                except ValueError:
                    amount = area = None
                yield {
                    "_counts": counts, "date": d, "amount": amount, "area": area,
                    "cancelled": bool((row.get("취소일") or "").strip()),
                    "rights": bool((row.get("권리구분") or "").strip()),
                    "district": (row.get("자치구명") or "").strip(),
                    "dong": (row.get("법정동명") or "").strip(),
                    "name": (row.get("건물명") or "").strip(),
                    "floor": (row.get("층") or "").strip(),
                }

    def _molit_sale_rows(path):
        text = path.read_text(encoding="cp949", errors="replace")
        lines = text.splitlines()
        hi = next((i for i, l in enumerate(lines) if "단지명" in l and "거래금액" in l), None)
        if hi is None:
            raise RuntimeError(f"MOLIT sale CSV header not found: {path.name}")
        for row in csv.DictReader(lines[hi:]):
            ym = (row.get("계약년월") or "").strip()
            day = (row.get("계약일") or "").strip()
            if len(ym) != 6 or not ym.isdigit() or not day.isdigit():
                yield {"_skip": True, "_counts": {}}
                continue
            d = ym + day.zfill(2)
            addr = (row.get("시군구") or "").strip().split()
            district = addr[1] if len(addr) > 1 else ""
            dong = addr[2] if len(addr) > 2 else ""
            try:
                amount = float((row.get("거래금액(만원)") or "0").replace(",", "")) / 10000.0
                area = float(row.get("전용면적(㎡)") or 0)
            except ValueError:
                amount = area = None
            release = (row.get("해제사유발생일") or "").strip()
            yield {
                "_counts": {}, "date": d, "amount": amount, "area": area,
                "cancelled": release not in ("", "-", "null"),
                "rights": False,
                "district": district, "dong": dong,
                "name": (row.get("단지명") or "").strip(),
                "floor": (row.get("층") or "").strip(),
            }

    _sale_ingest("seoul", _seoul_sale_rows())
    for _yr in sorted(molit_paths):
        _sale_ingest(f"molit{_yr}", _molit_sale_rows(molit_paths[_yr]))

    sale_rows = []
    for fp, counts in sale_fp_counts.items():
        sale_rows.extend([sale_fp_row[fp]] * max(counts.values()))
    log(f"  sale rows={len(sale_rows):,}  " + json.dumps(dict(sc), ensure_ascii=False))
    log(f"  sale by source: " + json.dumps({k: dict(v) for k, v in sc_by_source.items()}, ensure_ascii=False))

    # ---------------- rent ----------------
    log("[5/5] 전월세 실거래 집계 (2021~2025 ZIP + 현재 CSV, 보관본 간 중복 병합)")
    rent_fp_counts = collections.defaultdict(collections.Counter)
    rent_fp_row = {}
    rent_source_years = list(RENT_ARCHIVE_YEARS) + ["2026"]
    rc = {k: collections.Counter() for k in rent_source_years}
    matched_rent_names = collections.defaultdict(set)

    for src_year in rent_source_years:
        key = "rent2026" if src_year == "2026" else f"rent{src_year}"
        path = paths[key]
        c = rc[src_year]
        with path.open(encoding=csv_encoding(path), newline="", errors="replace") as fh:
            for row in csv.DictReader(fh):
                c["raw"] += 1
                d = fget(row, "계약일").strip()
                if not d:
                    continue
                if not (start_compact <= d <= end_compact):
                    continue
                c["inWindow"] += 1
                if fget(row, "건물용도").strip() != "아파트":
                    continue
                c["apartment"] += 1
                rent = fget(row, "임대료(만원)")
                if not str(rent).strip():
                    c["blankMonthlyRent"] += 1
                    continue
                try:
                    rent_f = float(rent)
                    dep = float(fget(row, "보증금(만원)") or 0)
                    area = float(fget(row, "임대면적", "임대면적(㎡)") or 0)
                except ValueError:
                    c["badNumber"] += 1
                    continue
                kind = fget(row, "전월세구분", "전월세 구분").strip()
                if kind != "전세" or rent_f != 0:
                    continue
                c["pureJeonse"] += 1
                if dep <= 0:
                    c["nonpositiveDeposit"] += 1
                    continue
                band = next((b for b in AREAS if int(b) <= area < int(b) + 1), None)
                if not band:
                    continue
                district = fget(row, "자치구명").strip()
                dong = fget(row, "법정동명").strip()
                name = fget(row, "건물명").strip()
                aid, how = matcher.match(district, dong, name)
                if not aid:
                    c["unmatched"] += 1
                    continue
                c["matched"] += 1
                matched_rent_names[aid].add(name)
                contract = fget(row, "신규계약구분", "신규갱신여부").strip()
                if contract not in ("신규", "갱신"):
                    contract = "구분미상"
                fp = (
                    aid, band, district, dong, name,
                    lot_norm(fget(row, "본번")), lot_norm(fget(row, "부번")),
                    lot_norm(fget(row, "층")), d,
                    num_norm(area), num_norm(dep),
                    fget(row, "계약기간").strip(), contract,
                )
                rent_fp_counts[fp][src_year] += 1
                if fp not in rent_fp_row:
                    rent_fp_row[fp] = {
                        "aid": aid, "band": band, "month": d[:4] + "-" + d[4:6],
                        "date": d, "price": dep / 10000.0,
                        "floor": lot_norm(fget(row, "층")), "name": name,
                        "contract": contract, "fp": fp,
                    }
        log(f"  {src_year}: " + json.dumps(dict(c), ensure_ascii=False))

    rent_rows = []
    for fp, counts in rent_fp_counts.items():
        n = max(counts.values())
        rent_rows.extend([rent_fp_row[fp]] * n)
    log(f"  rent rows={len(rent_rows):,} (fingerprint groups={len(rent_fp_counts):,}, cross-archive max-count merge)")

    # ---------------- aggregate ----------------
    sale_by = collections.defaultdict(list)
    for r in sale_rows:
        sale_by[(r["aid"], r["band"])].append(r)

    rent_all_by = collections.defaultdict(list)
    rent_new_by = collections.defaultdict(list)
    rent_renew_by = collections.defaultdict(list)
    rent_unknown_by = collections.defaultdict(list)
    for r in rent_rows:
        rent_all_by[(r["aid"], r["band"])].append(r)
        if r["contract"] == "신규":
            rent_new_by[(r["aid"], r["band"])].append(r)
        elif r["contract"] == "갱신":
            rent_renew_by[(r["aid"], r["band"])].append(r)
        else:
            rent_unknown_by[(r["aid"], r["band"])].append(r)

    coverage = {"sale": {}, "rent": {}}
    for band in AREAS:
        coverage["sale"][band] = {"current": 0, "currentNGe3": 0, "history": 0, "monthlyNonNull": 0}
        coverage["rent"][band] = {"current": 0, "currentNGe3": 0, "history": 0, "monthlyNonNull": 0}

    linked_ids = set()
    for a in apartments:
        aid = a["id"]
        old_prices = a.get("prices") or {}
        sale_out, rent_out = {}, {}
        for band in AREAS:
            srows = sale_by.get((aid, band), [])
            rrows = rent_new_by.get((aid, band), [])
            sale_out[band] = sale_summary(srows, months, current_months) if srows else empty_sale(months, current_months, band)
            rent_out[band] = rent_summary(rrows, "rent", months, current_months) if rrows else empty_rent(months, current_months, band)
            for mode, out in (("sale", sale_out[band]), ("rent", rent_out[band])):
                cov = coverage[mode][band]
                if out["current"] is not None:
                    cov["current"] += 1
                if (out.get("currentN") or 0) >= 3:
                    cov["currentNGe3"] += 1
                if (out.get("totalN") or 0) > 0:
                    cov["history"] += 1
                cov["monthlyNonNull"] += sum(1 for s in out["series"] if s.get("median") is not None)
        a["prices"] = {"sale": sale_out, "rent": rent_out}
        names = sorted(matched_sale_names.get(aid, set()) | matched_rent_names.get(aid, set()))
        a["transactionNames"] = names
        a["transactionMapping"] = {
            "window": f"{window_start}~{window_end}",
            "snapshotDate": snapshot_date,
            "matchedNames": names,
            "saleRows": sum(len(sale_by.get((aid, b), [])) for b in AREAS),
            "rentRows": sum(len(rent_all_by.get((aid, b), [])) for b in AREAS),
            "rentNewRows": sum(len(rent_new_by.get((aid, b), [])) for b in AREAS),
            "status": "linked" if names else "unmatched",
        }
        if names:
            linked_ids.add(aid)
        if a.get("addedFromRawMaster"):
            any_current = any(
                a["prices"][m][b].get("current") is not None
                for m in ("sale", "rent") for b in AREAS
            )
            a["dataCompleteness"] = (
                f"master+transactions ({len(months)}m linked)" if any_current
                else "master-only; prices/education/routes unknown"
            )
            a["selectionNote"] = (
                "서울시 OA-15818 관리단지 세대수 순 구별 최대 30개 대표 후보(추가). "
                f"실거래·전월세는 최근 {len(months)}개월 롤링 재집계에 명칭이 유일하게 연결된 경우만 반영. "
                "학교·교통 원자료는 미연결. 서울 전체 완전 순위·현입주·철거 상태 현장확인 아님."
            )

    # ---------------- meta ----------------
    obs = {
        "sale": len(sale_rows),
        "rent": sum(1 for r in rent_rows if r["contract"] == "신규"),
        "rentAll": len(rent_rows),
        "rentRenewal": sum(1 for r in rent_rows if r["contract"] == "갱신"),
        "rentUnknown": sum(1 for r in rent_rows if r["contract"] == "구분미상"),
    }
    sale_ids = {r["aid"] for r in sale_rows}
    rent_ids = {r["aid"] for r in rent_rows}

    rent_q = rent_quality(rent_rows)
    meta = site.setdefault("meta", {})
    meta.update({
        "periodStart": window_start,
        "periodEnd": window_end,
        "pricePeriod": period_label(current_months),
        "priceUnit": "억원",
        "calendarMonthCount": len(months),
        "dataSnapshotDate": snapshot_date,
        "observationCounts": obs,
        "priceCoverage": coverage,
        "rentalBudgetGuardCount": sum(1 for a in apartments if a.get("rentCaution")),
        "apartmentCount": len(apartments),
        "districtCount": len({a.get("district") for a in apartments if a.get("district")}),
        "transactionLinking": {
            "method": "법정동+단지명·검증별칭 exact/normalised; 추가 단지는 동일 법정동 유일 포함관계만",
            "window": f"{window_start}~{window_end}",
            "snapshotDate": snapshot_date,
            "apartmentCount": len(apartments),
            "linkedApartmentCount": len(linked_ids),
            "saleLinkedApartmentCount": len(sale_ids),
            "rentLinkedApartmentCount": len(rent_ids),
            "saleRows": len(sale_rows),
            "rentRows": len(rent_rows),
            "rentNewRows": obs["rent"],
            "unmatchedApartments": len(apartments) - len(linked_ids),
            "rawSources": {
                "sale": "OA-21275 CSV + 국토교통부 조건별 자료제공 연도별 CSV(과거분)",
                **{f"rent{y}": f"OA-21276 {y} ZIP" for y in RENT_ARCHIVE_YEARS},
                "rent2026": "OA-21276 현재 CSV",
                **{f"saleMolit{y}": f"MOLIT 조건별 자료제공 {y} CSV" for y in sorted(molit_paths)},
            },
            "rawFileHashes": {
                key: {"bytes": paths[key].stat().st_size, "sha256": sha256_file(paths[key])}
                for key in ("sale", *(f"rent{y}" for y in RENT_ARCHIVE_YEARS), "rent2026")
            } | {
                f"saleMolit{y}": {"bytes": molit_paths[y].stat().st_size, "sha256": sha256_file(molit_paths[y])}
                for y in sorted(molit_paths)
            },
            "rawCounts": {"sale": dict(sc), "saleBySource": {k: dict(v) for k, v in sc_by_source.items()}, "rent": {k: dict(v) for k, v in rc.items()}},
            "fuzzyAliasMatches": matcher.fuzzy_log,
            "fuzzyAliasMatchCount": len(matcher.fuzzy_log),
        },
        "transactionRefresh": {
            "role": f"최근 {len(months)}개월 실거래·전월세 롤링 재집계",
            "refreshedAt": datetime.now().astimezone().isoformat(timespec="seconds"),
            "snapshotDate": snapshot_date,
            "window": [window_start, window_end],
            "months": len(months),
            "currentPeriod": period_label(current_months),
            "saleRows": len(sale_rows),
            "rentRows": len(rent_rows),
            "rentNewRows": obs["rent"],
            "linkedApartments": len(linked_ids),
            "sourceUrls": {
                "sale": "https://data.seoul.go.kr/dataList/OA-21275/S/1/datasetView.do",
                "rent": "https://data.seoul.go.kr/dataList/OA-21276/S/1/datasetView.do",
            },
        },
        "rentalObservationAudit": {
            "identicalObservedFieldsGroups": rent_q["identicalObservedFieldGroups"],
            "identicalObservedFieldsRows": rent_q["repeatedObservedFieldRows"],
            "rawN": len(rent_rows),
            "distinctObservedFieldN": rent_q["distinctObservedFieldN"],
            "note": "보관본 간 동일 관측필드는 최대 관측횟수로 병합; 한 보관본 안의 반복은 보존.",
        },
        "saleRepeatedGroups": sum(
            1 for rr in collections.Counter(
                (r["aid"], r["area"], r["date"], r["price"], r["floor"], r["name"])
                for r in sale_rows
            ).values() if rr > 1
        ),
        "baseline125CorePriceFieldsChecked": None,
        "selection": (
            f"서울 25구 × 구별 최대 30개 관리단지(총 {len(apartments)}곳). 세대수 순. "
            "기존 v4 375(검증 별칭) + 서울시 OA-15818 실원본 추가. "
            f"실거래·전월세는 {window_start}~{window_end} 최근 {len(months)}개월 롤링 재집계"
            f"({snapshot_date}까지 신고분 반영, 현재 대표가격 {period_label(current_months)}). "
            "명칭이 유일하게 연결된 단지만 가격 반영, 나머지는 가격 미확인. "
            "서울 전체 완전 순위·현입주·철거 전수확인 아님."
        ),
    })

    # 루트 sources·educationMeta·revision의 오래된 기간·규모 문구를 현재 집계에 맞춘다.
    for s in site.get("sources", []):
        if s.get("name") == "서울시 부동산 실거래가 정보":
            s["notes"] = (
                f"OA-21275 최신 CSV와 국토교통부 조건별 자료제공 과거분을 매일 다시 받아 {window_start}~{window_end} "
                f"최근 {len(months)}개월로 재집계. {len(apartments)}개 관리단지 3면적 확장. "
                f"스냅샷 기준일 {snapshot_date}."
            )
        elif s.get("name") == "서울시 부동산 전월세가 정보":
            s["notes"] = (
                f"OA-21276 2021~2025 ZIP·현재 CSV를 매일 다시 받아 "
                f"{window_start}~{window_end} 최근 {len(months)}개월로 재집계. "
                f"{len(apartments)}개 관리단지 3면적 확장, 신규/갱신/미상 보존, "
                "보관본 간 동일 관측필드는 최대 관측횟수로 병합."
            )
    em = site.get("educationMeta")
    if isinstance(em, dict):
        em["scopeNote"] = (
            f"보존한 동일 교육 원스냅샷을 {len(apartments)}개 관리단지에 재계산. "
            "교육 원자료는 최신으로 다시 다운로드하지 않음."
        )
    meta["webDataScope"] = (
        f"{len(apartments)}개 관리단지×3면적의 매매·명시적 신규전세. "
        "갱신·미상은 지식 JSON, 전체 참고전세는 전체 데이터 JSON에 별도 보존."
    )
    rev = meta.setdefault("revision", {})
    rev["focus"] = (
        f"{len(apartments)}개 관리단지·24/34/44평형 참고(59/84/114㎡ 구간)·가격6종 확장"
    )
    rev["newRawDownload"] = True
    rev["dataSnapshotChanged"] = True

    lim = meta.setdefault("limitations", [])
    lim[:] = [
        s for s in lim
        if not (s.startswith("가격·전세 집계는") or s.startswith("전세 원자료")
                or s.startswith("명칭·법정동") or s.startswith("마지막 월")
                or s.startswith("원자료 조회일은")
                or s.startswith("분석기간은")
                or s.startswith("매매 과거 자료는")
                or s.startswith("데이터 신선도: 일별 배치"))
    ]
    lim.extend([
        f"가격·전세 집계는 {window_start}~{window_end} 최근 {len(months)}개월(완결 월) 기준이다. "
        f"{snapshot_date}까지의 신고분은 원자료에 포함했지만, {len(months)}개월 월별 버킷은 완결 월까지만 사용했다.",
        f"마지막 월({months[-1]})은 신고 지연으로 과소계상될 수 있다. 월별 신고행 수와 중앙값을 함께 확인해야 한다.",
        "매매 과거 자료는 국토교통부 실거래가공개시스템 조건별 자료제공(연도별 CSV)으로 보강했고, "
        "서울시 OA-21275와 겹치는 기간의 동일 거래는 출처별 최대 관측횟수로 병합했다.",
        "전세 원자료 2021·2022·2023·2024·2025 ZIP과 현재 CSV의 동일 관측필드는 보관본 간 최대 관측횟수로 병합했고, "
        "한 보관본 안의 반복은 삭제하지 않았다. 신고행 수는 독립 계약 수를 보증하지 않는다.",
        "명칭·법정동이 원자료와 일치하지 않는 단지는 가격을 연결하지 않았다(가격 미확인). "
        "추가 단지 중 학교·교통 원자료가 없는 곳은 교육·교통도 미확인이다.",
    ])
    meta["dataFreshnessNote"] = (
        f"일별 배치는 매일 재빌드·재스탬프하지만, 실제 거래 값은 이 재집계 스크립트가 "
        f"최신 원자료를 받아 다시 돌 때 갱신된다. 현재 스냅샷 기준일={snapshot_date}, "
        f"집계창={window_start}~{window_end}."
    )

    # ---------------- write ----------------
    if args.dry_run:
        log("dry-run: data.json not written")
    else:
        site_path.write_text(json.dumps(site, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
        report = {
            "generatedAt": datetime.now().astimezone().isoformat(timespec="seconds"),
            "snapshotDate": snapshot_date,
            "window": [window_start, window_end],
            "months": len(months),
            "currentPeriod": period_label(current_months),
            "apartments": len(apartments),
            "linkedApartments": len(linked_ids),
            "saleLinkedApartments": len(sale_ids),
            "rentLinkedApartments": len(rent_ids),
            "observationCounts": obs,
            "coverage": coverage,
            "fuzzyAliasMatchCount": len(matcher.fuzzy_log),
            "fuzzyAliasMatches": matcher.fuzzy_log,
            "rawCounts": {"sale": dict(sc), "saleBySource": {k: dict(v) for k, v in sc_by_source.items()}, "rent": {k: dict(v) for k, v in rc.items()}},
        }
        (data_dir / "price_refresh_report.json").write_text(
            json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        log(f"✓ wrote {site_path}")
        log(f"✓ wrote {data_dir / 'price_refresh_report.json'}")

    log("-" * 72)
    if matcher.fuzzy_log:
        log(f"fuzzy alias matches ({len(matcher.fuzzy_log)}):")
        for m in matcher.fuzzy_log:
            log(f"  {m['district']} {m['dong']}: '{m['transactionName']}' -> '{m['apartmentName']}' ({m['method']})")
    log(f"linked apartments: {len(linked_ids)}/{len(apartments)} "
        f"(sale {len(sale_ids)}, rent {len(rent_ids)}, fuzzy aliases {len(matcher.fuzzy_log)})")
    for band in AREAS:
        log(f"  {band}㎡ current coverage: "
            f"sale {coverage['sale'][band]['current']} / rent {coverage['rent'][band]['current']}")
    log(f"observationCounts: {json.dumps(obs, ensure_ascii=False)}")
    log(f"elapsed {time.time() - t0:.1f}s")


if __name__ == "__main__":
    main()
