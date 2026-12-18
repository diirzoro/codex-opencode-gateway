from datetime import date, datetime, timedelta, timezone
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, text
from sqlalchemy.orm import sessionmaker
from alembic.migration import MigrationContext
from alembic.operations import Operations
from app.main import app
from app.routes import traffic as t
from app.routes.dependencies import require_user

headers = {"sec-fetch-site": "same-origin", "origin": "http://testserver", "content-type": "text/plain"}


@pytest.fixture
def site(tmp_path, monkeypatch):
    engine = create_engine("sqlite:///" + str(tmp_path / "isolated.db"))
    with engine.begin() as conn:
        with Operations.context(MigrationContext.configure(conn)):
            import runpy
            runpy.run_path("alembic/versions/0056_public_counts.py")["upgrade"]()
    monkeypatch.setattr(t, "SessionLocal", sessionmaker(engine))
    monkeypatch.setattr(t, "_windows", {})

    def database():
        with t.SessionLocal() as db:
            yield db
    monkeypatch.setitem(app.dependency_overrides, t.get_db, database)
    yield TestClient(app)


def owner(monkeypatch):
    monkeypatch.setitem(app.dependency_overrides, require_user, lambda: SimpleNamespace(role="owner"))


@pytest.mark.parametrize("authorized_role", ["admin", "owner"])
def test_access_and_history(site, monkeypatch, authorized_role):
    url = "/api/admin/traffic"
    assert site.get(url).status_code == 401
    for role in ("guest", "client"):
        monkeypatch.setitem(app.dependency_overrides, require_user, lambda: SimpleNamespace(role=role))
        assert site.get(url).status_code == 403
    monkeypatch.setitem(app.dependency_overrides, require_user, lambda: SimpleNamespace(role=authorized_role))
    assert site.get(url).json()["since"] is None
    t.maintain()
    for n in (1, 7, 30):
        r = site.get(url, params={"days": n})
        assert "no-store" in r.headers["cache-control"]
        assert list(r.json()["series"].values()) == [None]*(n-1)+[0]
    assert site.get(url+"?days=3").status_code == 400
    assert datetime(2026, 1, 1, 21, tzinfo=timezone.utc).astimezone(t.ADEN).day == 2
    with t.SessionLocal() as db:
        cutoff = min(t.today().replace(month=1, day=1), t.today() - timedelta(days=29))
        db.execute(text("UPDATE public_counts SET day=:d"), {"d": cutoff - timedelta(days=1)})
        db.commit()
        t.maintain()
        assert db.scalar(text("SELECT count(*) FROM public_counts")) == 1


def test_pages_and_answers(site, monkeypatch):
    owner(monkeypatch)
    doc = {"sec-fetch-dest": "document", "cf-ipcountry": "US"}
    for path in ("/", "/?login=1", "/?github=1", "/admin", "/auth", "/workspace",
                 "/styles.css", "/api/admin/traffic", "/en/demo?qa=1"):
        site.get(path, headers=doc)
    for extra in ({"user-agent": "Googlebot"}, {"x-gateway-qa": "1"}, {"sec-fetch-dest": "iframe"}):
        site.get("/ar/demo", headers=doc | extra)
    site.get("/en/demo", headers=doc)
    endpoint = "/api/public/pulse"
    assert site.post(endpoint, content="unknown", headers=headers | {"x-gateway-qa": "1"}).status_code == 403
    assert site.post(endpoint, content="worked", headers=headers).status_code == 204
    assert site.post(endpoint, content="free text", headers=headers).status_code == 400
    assert site.post(endpoint, content="start", headers=headers | {"origin":"https://example.org"}).status_code == 403
    monkeypatch.setattr(t, "country", lambda request: "YE")
    for _ in range(2):
        assert site.post(endpoint, content="external", headers=headers).status_code == 204
    data = site.get("/api/admin/traffic").json()
    assert data["countries"] == {"--": 1, "YE": 2}
    assert data["regions"] == {"unknown": 1, "middle_east": 2}
    assert data["pages"] == {"/en/demo": 1, "/": 2}
    assert data["answers"] == {"worked": 1}
    assert data["sources"] == {"unknown": 1, "external": 2}
    for _ in range(29):
        site.post(endpoint, content="other", headers=headers)
    assert site.post(endpoint, content="other", headers=headers).status_code == 429



def test_report_groups_country_counts_without_overlap(site, monkeypatch):
    owner(monkeypatch)
    assert t.REGION_BY_COUNTRY.keys() == t.ISO
    with t.SessionLocal() as db:
        for country_code, count in (
            ("YE", 2), ("SA", 3), ("EG", 1), ("KE", 2), ("FR", 3), ("US", 4),
            ("JP", 1), ("NZ", 2), ("AQ", 1), ("--", 2),
        ):
            t.increment(db, "/ar/demo", country_code, "unknown", n=count)
        t.increment(db, "coverage", n=0)
        t.increment(db, "worked")
    result = site.get("/api/admin/traffic?days=1").json()
    assert result["regions"] == {
        "middle_east": 6, "africa": 2, "europe": 3, "americas": 4,
        "asia": 1, "oceania": 2, "other": 1, "unknown": 2,
    }
    assert sum(result["regions"].values()) == sum(result["series"].values()) == 21


def test_lookup(monkeypatch):
    monkeypatch.setenv("GATEWAY_TRUSTED_CLIENT_COUNTRY_MMDB", "/fixture")
    request = SimpleNamespace(client=SimpleNamespace(host="8.8.8.8"))
    for code, expected in (("YE","YE"),("XX","--"),("AA","--"),("T1","--"),(None,"--")):
        monkeypatch.setattr(t, "reader", lambda path: SimpleNamespace(get=lambda ip: {"country":{"iso_code":code}}))
        assert t.country(request) == expected


def test_public_shell_and_arabic_font(site):
    shell = site.get("/")
    assert shell.headers["cache-control"] == "no-cache"
    assert "visitorCounts" not in shell.text
    version = shell.text.split('src="app.js?v=', 1)[1].split('"', 1)[0]
    script = site.get("/app.js?v=" + version)
    assert "immutable" in script.headers["cache-control"]
    assert "immutable" not in site.get("/app.js?v=stale").headers["cache-control"]
    font = site.get("/assets/fonts/noto-sans-arabic-regular.woff2")
    assert font.headers["content-type"] == "font/woff2"
    assert font.content.startswith(b"wOF2")
    assert site.get("/assets/fonts/OFL-NotoSansArabic.txt").status_code == 404


def test_campaign_names_only_and_mixed_sensitive_queries(site, monkeypatch):
    owner(monkeypatch)
    for query in ("utm_source=sample-source&utm_campaign=sample-campaign", "fbclid=sample-click",
                  "utm_medium=social&code=unused", "ref=sample&qa=1", "utm_id=1&login=1",
                  "utm_source=sample&github=1", "utm_campaign=sample&state=unused"):
        site.get("/ar/demo?" + query, headers={"sec-fetch-dest": "document"})
    report = site.get("/api/admin/traffic")
    assert report.json()["pages"] == {"/ar/demo": 2}
    assert "sample" not in report.text


def test_cumulative_visit_totals_and_regions(site, monkeypatch):
    url = "/api/admin/traffic/summary"
    assert site.get(url).status_code == 401
    monkeypatch.setitem(app.dependency_overrides, require_user, lambda: SimpleNamespace(role="guest"))
    assert site.get(url).status_code == 403
    monkeypatch.setitem(app.dependency_overrides, require_user, lambda: SimpleNamespace(role="admin"))
    end = date(2026, 12, 18)
    monkeypatch.setattr(t, "today", lambda: end)
    assert site.get(url).json()["today"]["views"] is None
    with t.SessionLocal() as db:
        for day, country, count in (
            (date(2025, 12, 31), "KE", 9),
            (date(2026, 2, 4), "US", 4),
            (date(2026, 12, 8), "FR", 3),
            (end, "YE", 2),
            (end, "--", 1),
        ):
            monkeypatch.setattr(t, "today", lambda: day)
            t.increment(db, "/ar/demo", country, "unknown", n=count)
        monkeypatch.setattr(t, "today", lambda: end)
        t.increment(db, "worked")
        t.maintain()

    response = site.get(url)
    assert response.status_code == 200 and "no-store" in response.headers["cache-control"]
    data = response.json()
    assert data["today"] == {
        "start": "2026-12-18", "end": "2026-12-18", "views": 3,
        "regions": {"middle_east": 2, "unknown": 1}, "days_in_period": 1,
        "days_observed": 1, "observed_since": "2026-12-18",
    }
    assert data["month"]["views"] == 6 and data["month"]["days_observed"] == 2
    assert data["year"]["views"] == 10 and data["year"]["observed_since"] == "2026-02-04"
    assert data["year"]["regions"] == {"americas": 4, "europe": 3, "middle_east": 2, "unknown": 1}
    assert set(data) == {"today", "month", "year"}
    with t.SessionLocal() as db:
        t.increment(db, "/ar/demo", "YE", "unknown")
    assert site.get(url).json()["today"]["views"] == 4
