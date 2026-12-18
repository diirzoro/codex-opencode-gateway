"""Only closed dimensions cross the storage boundary."""
import os
import re
import time
from datetime import datetime, timedelta
from functools import lru_cache
from ipaddress import ip_address
from threading import Lock
from urllib.parse import urlsplit
from zoneinfo import ZoneInfo

from fastapi import Body, APIRouter, Depends, HTTPException, Request, Response
from sqlalchemy import bindparam, text
from sqlalchemy.exc import SQLAlchemyError

from ..database import SessionLocal, get_db
from .dependencies import require_admin

router = APIRouter(include_in_schema=False)
ADEN = ZoneInfo("Asia/Aden")
PAGES = {"/ar/project-preview", "/en/project-preview", "/ar/demo", "/en/demo", "/ar/aden-cafe/"}
# Keep aligned with publicEntryKeys in app.js. Never persist parameter values.
PUBLIC_ENTRY_KEYS = frozenset("""
utm_source utm_medium utm_campaign utm_term utm_content utm_id
utm_source_platform utm_creative_format utm_marketing_tactic
gclid gbraid wbraid fbclid msclkid ttclid igshid igsh ref source lang
""".split())
CHOICES = {"worked", "start", "build", "preview", "other"}
ISO = frozenset("""
AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ
CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR
GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP
KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ
NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW
SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ
UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW
""".split())
BOT = re.compile("bot|crawler|spider|headless|lighthouse|playwright|curl|wget|python|monitor|fetcher|slurp|synthetic", re.I)

# Reporting groups use UN M49 regions with a separate Middle East bucket.
# Egypt, Iran and Türkiye are included in that bucket for this report.
REGION_BY_COUNTRY = {
    code: region
    for region, countries in {
        "middle_east": "AE BH EG IL IQ IR JO KW LB OM PS QA SA SY TR YE",
        "africa": "AO BF BI BJ BW CD CF CG CI CM CV DJ DZ EH ER ET GA GH GM GN GQ GW IO KE KM LR LS LY MA MG ML MR MU MW MZ NA NE NG RE RW SC SD SH SL SN SO SS ST SZ TD TF TG TN TZ UG YT ZA ZM ZW",
        "europe": "AD AL AT AX BA BE BG BY CH CZ DE DK EE ES FI FO FR GB GG GI GR HR HU IE IM IS IT JE LI LT LU LV MC MD ME MK MT NL NO PL PT RO RS RU SE SI SJ SK SM UA VA",
        "americas": "AG AI AR AW BB BL BM BO BQ BR BS BZ CA CL CO CR CU CW DM DO EC FK GD GF GL GP GT GY HN HT JM KN KY LC MF MQ MS MX NI PA PE PM PR PY SR SV SX TC TT US UY VC VE VG VI",
        "asia": "AF AM AZ BD BN BT CC CN CX CY GE HK ID IN JP KG KH KP KR KZ LA LK MM MN MO MV MY NP PH PK SG TH TJ TL TM TW UZ VN",
        "oceania": "AS AU CK FJ FM GU KI MH MP NC NF NR NU NZ PF PG PN PW SB TK TO TV UM VU WF WS",
        "other": "AQ BV GS HM",
    }.items()
    for code in countries.split()
}


def today():
    return datetime.now(ADEN).date()


@lru_cache(maxsize=1)
def reader(path):
    import maxminddb
    return maxminddb.open_database(path)


def country(request):
    # Only opt in after the operator verifies the ASGI client address chain.
    path = os.getenv("GATEWAY_TRUSTED_CLIENT_COUNTRY_MMDB")
    if path and request.client:
        try:
            address = ip_address(request.client.host)
            if address.is_global:
                code = reader(path).get(str(address))["country"]["iso_code"]
                if code in ISO:
                    return code
        except Exception:  # Missing reader, unreadable database or invalid record.
            pass
    return "--"


def excluded(request):
    ua = request.headers.get("user-agent", "")
    return (not ua or BOT.search(ua) or "x-gateway-qa" in request.headers
            or "prefetch" in (request.headers.get("purpose", "") + request.headers.get("sec-purpose", "")))


def increment(db, bucket, region="", source="", n=1):
    db.execute(text("""
        INSERT INTO public_counts(day,bucket,country,source,n)
        VALUES (:day,:bucket,:region,:source,:n)
        ON CONFLICT(day,bucket,country,source) DO UPDATE SET n=public_counts.n+excluded.n
    """), dict(day=today(), bucket=bucket, region=region, source=source, n=n))
    db.commit()


def maintain():
    end = today()
    cutoff = min(end.replace(month=1, day=1), end - timedelta(days=29))
    with SessionLocal() as db:
        db.execute(text("DELETE FROM public_counts WHERE day < :start"), {"start": cutoff})
        increment(db, "coverage", n=0)


def record(request, page, source):
    with SessionLocal() as db:
        increment(db, page, country(request), source)


def public_document(request, page):
    if (request.method != "GET" or request.headers.get("sec-fetch-dest") != "document"
            or excluded(request) or any(key.lower() not in PUBLIC_ENTRY_KEYS for key in request.query_params)):
        return
    try:
        host = urlsplit(request.headers.get("referer", "")).hostname
        source = "unknown" if not host else "internal" if host == request.url.hostname else "external"
        record(request, page, source)
    except (SQLAlchemyError, ValueError):
        pass  # Public HTML must remain available during rollout.


_lock = Lock()
_windows = {}


def throttle(kind, maximum):
    # Per worker, deliberately no per-client identifiers.
    with _lock:
        minute = int(time.monotonic() // 60)
        previous, used = _windows.get(kind, (minute, 0))
        count = used if minute == previous else 0
        if count >= maximum:
            raise HTTPException(429)
        _windows[kind] = (minute, count + 1)


@router.post("/api/public/pulse", status_code=204)
def pulse(request: Request, choice: str = Body(media_type="text/plain", max_length=10)):
    if (request.headers.get("sec-fetch-site") != "same-origin" or not request.headers.get("origin")
            or request.url.query or excluded(request)):
        raise HTTPException(403)
    if choice in CHOICES:
        throttle("answer", 30)
        with SessionLocal() as db:
            increment(db, choice)
    elif choice in {"internal", "external", "unknown"}:
        throttle("page", 600)
        record(request, "/", choice)
    else:
        raise HTTPException(400)
    return Response(status_code=204)


@router.get("/api/admin/traffic", dependencies=[Depends(require_admin)])
def report(response: Response, days: int = 7, db=Depends(get_db)):
    if days not in (1, 7, 30):
        raise HTTPException(400)
    response.headers["Cache-Control"] = "private, no-store"
    now = datetime.now(ADEN)
    end = now.date()
    series = {str(end-timedelta(days=i)): None for i in reversed(range(days))}
    groups = {"pages": {}, "countries": {}, "regions": {}, "sources": {}, "answers": {}}
    rows = db.execute(text("SELECT * FROM public_counts WHERE day BETWEEN :start AND :end"),
                      {"start": end-timedelta(days=29), "end": end})
    history = set()
    for day, bucket, country_code, source, n in rows:
        key = str(day)
        if bucket not in CHOICES:
            history.add(key)
        if key not in series:
            continue
        if bucket in CHOICES:
            groups["answers"][bucket] = n + groups["answers"].get(bucket, 0)
            continue
        series[key] = (series[key] or 0) + n
        if bucket != "coverage":
            location = REGION_BY_COUNTRY.get(country_code, "unknown")
            for name, value in (
                ("pages", bucket), ("countries", country_code), ("regions", location), ("sources", source)
            ):
                groups[name][value] = groups[name].get(value, 0) + n
    return dict(series=series, refreshed=now.isoformat(timespec="seconds"),
                since=min(history, default=None), **groups)


@router.get("/api/admin/traffic/summary", dependencies=[Depends(require_admin)])
def summary(response: Response, db=Depends(get_db)):
    response.headers["Cache-Control"] = "private, no-store"
    end = today()
    starts = {
        "today": end,
        "month": end.replace(day=1),
        "year": end.replace(month=1, day=1),
    }
    totals = {
        period: {"start": str(start), "end": str(end), "views": None, "regions": {},
                 "days_in_period": (end - start).days + 1}
        for period, start in starts.items()
    }
    observed = {period: set() for period in starts}
    rows = db.execute(text("""
        SELECT day, country, SUM(n)
        FROM public_counts
        WHERE day BETWEEN :start AND :end AND bucket NOT IN :answers
        GROUP BY day, country
    """).bindparams(bindparam("answers", expanding=True)),
        {"start": starts["year"], "end": end, "answers": sorted(CHOICES)})

    for day, country_code, count in rows:
        count = int(count)
        date_key = str(day)
        for period, total in totals.items():
            if date_key < total["start"]:
                continue
            observed[period].add(date_key)
            total["views"] = (total["views"] or 0) + count
            if count:
                region = REGION_BY_COUNTRY.get(country_code, "unknown")
                total["regions"][region] = total["regions"].get(region, 0) + count

    for period, days in observed.items():
        totals[period]["days_observed"] = len(days)
        totals[period]["observed_since"] = min(days, default=None)
    return totals
