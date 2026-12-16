from dataclasses import replace
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from uuid import uuid4
from zoneinfo import ZoneInfo

from fastapi import Response
from fastapi.testclient import TestClient
import pytest
from sqlalchemy import create_engine, event, select, update
from sqlalchemy.orm import Session
from sqlalchemy.pool import StaticPool

from app.config import settings
from app.database import Base, get_db
from app.main import app
from app.models import AuthSession, User
from app.routes import auth, management
from app.security.sessions import hash_session_token, idle_expires_at
from app.services import guest_workspace, workspaces
from app.services.entitlements import aware


@pytest.fixture
def guest_site(tmp_path, monkeypatch):
    engine = create_engine("sqlite://", poolclass=StaticPool, connect_args={"check_same_thread": False})

    @event.listens_for(engine, "connect")
    def foreign_keys(connection, _):
        connection.execute("PRAGMA foreign_keys=ON")

    Base.metadata.create_all(engine)
    def test_session():
        with Session(engine) as db:
            yield db

    app.dependency_overrides[get_db] = test_session
    monkeypatch.setenv("GATEWAY_GUEST_WORKSPACE", "1")
    cfg = replace(settings, workspace_root=tmp_path / "workspaces", runtime_root=tmp_path / "runtime")
    monkeypatch.setattr(guest_workspace, "settings", cfg)
    monkeypatch.setattr(workspaces, "settings", cfg)
    monkeypatch.setattr(management, "_ai_guest_default", lambda db: {
        "provider_id": "opencode", "model_id": "default-free",
    })
    monkeypatch.setattr(management, "_ai_pi_invalidate", lambda *args, **kwargs: None)
    native = []
    monkeypatch.setattr(guest_workspace, "purge_native", lambda user, projects: native.append((user, projects)))
    try:
        yield engine, cfg, native
    finally:
        app.dependency_overrides.pop(get_db)
        engine.dispose()


def guest_client():
    return TestClient(app, base_url="https://gateway.example")


def start(client):
    result = client.post("/api/auth/guest", json={"language": "ar"})
    assert result.status_code == 200, result.text
    return result.json()


def test_guest_workspaces_are_private_and_expire_in_one_hour(guest_site):
    engine, cfg, native = guest_site
    first, second = guest_client(), guest_client()
    person = [start(first), start(second)]
    assert person[0]["id"] != person[1]["id"]
    assert start(first)["id"] == person[0]["id"]
    with Session(engine) as db:
        for session in db.scalars(select(AuthSession)):
            assert idle_expires_at(session) - aware(session.last_seen_at) == timedelta(hours=1)

    request = {"source_type": "template", "template": "aden-cafe-demo", "project_name": "مقهى عدن"}
    projects = []
    for client in first, second:
        result = client.post("/api/projects", json=request)
        assert result.status_code == 201, result.text
        projects.append(result.json())
    assert first.post("/api/projects", json=request).status_code == 409

    first_workspace, second_workspace = [item["workspace"]["id"] for item in projects]
    first_path = f"/api/workspaces/{first_workspace}"
    second_path = f"/api/workspaces/{second_workspace}"
    assert first.get(first_path + "/preview").status_code == 200
    assert first.get(first_path + "/storage").json()["limit_mb"] == 50
    assert second.get(second_path + "/preview").status_code == 200
    assert first.get(second_path + "/preview").status_code == 404
    assert second.get(first_path).status_code == 404
    assert guest_client().get(first_path).status_code == 401
    assert first.get("/api/native-test/state").status_code == 200
    assert first.get("/api/admin/users").status_code == 403
    assert first.get(first_path + "/export").status_code == 403
    assert first.post(first_path + "/preview/access").status_code == 403

    first_root = cfg.workspace_root / person[0]["id"]
    second_root = cfg.workspace_root / person[1]["id"]
    assert first_root.is_dir() and second_root.is_dir()
    expired_at = datetime.now(timezone.utc) - timedelta(seconds=1)
    with Session(engine) as db:
        first_user = db.scalar(select(User).where(User.username == person[0]["username"]))
        db.execute(update(AuthSession).where(AuthSession.user_id == first_user.id).values(expires_at=expired_at))
        first_user.trial_ends_at = expired_at
        db.commit()
        first_id = first_user.id
    assert first.get(first_path).status_code == 401
    with Session(engine) as db:
        assert guest_workspace.purge(db, first_id)
        assert db.get(User, first_id) is None
    assert not first_root.exists() and second_root.is_dir()
    assert str(native[0][0]) == person[0]["id"]
    assert second.get(second_path + "/preview").status_code == 200
    assert first.post("/api/auth/guest", json={"language": "ar"}).status_code == 410
    assert second.post("/api/auth/logout").status_code == 204
    assert second_root.is_dir()
    assert second.get(second_path).status_code == 401
    assert start(second)["id"] == person[1]["id"]
    assert second.get(second_path + "/preview").status_code == 200


def test_guest_availability_defaults_closed(monkeypatch):
    monkeypatch.delenv("GATEWAY_GUEST_WORKSPACE", raising=False)
    client = guest_client()
    assert client.get("/api/auth/guest/availability").json() == {"enabled": False}
    assert client.post("/api/auth/guest", json={"language": "ar"}).status_code == 404

def test_stale_login_cookie_does_not_block_guest_start(guest_site):
    engine, _, _ = guest_site
    stamp = datetime.now(timezone.utc)
    raw = "test-customer-session"
    with Session(engine) as db:
        customer = User(id=uuid4(), username="test_customer", email="customer@example.invalid",
                        password_hash="test", phone="", postal_code="", role="customer",
                        status="active", trial_started_at=stamp, trial_ends_at=stamp + timedelta(days=30))
        db.add(customer)
        db.add(AuthSession(user_id=customer.id, token_hash=hash_session_token(raw),
                           last_seen_at=stamp, expires_at=stamp + timedelta(days=1)))
        db.commit()

    client = guest_client()
    client.cookies.set(settings.session_cookie_name, raw)
    assert client.post("/api/auth/guest", json={"language": "ar"}).status_code == 409
    with Session(engine) as db:
        db.execute(update(AuthSession).where(AuthSession.token_hash == hash_session_token(raw))
                   .values(last_seen_at=stamp - timedelta(minutes=16)))
        db.commit()
    guest = start(client)
    assert guest["role"] == "guest"
    assert client.post("/api/auth/logout").status_code == 204
    assert start(client)["id"] == guest["id"]

    unknown = guest_client()
    unknown.cookies.set(settings.session_cookie_name, "nonexistent-old-cookie")
    assert start(unknown)["role"] == "guest"


def test_guest_can_resume_without_main_cookie_and_after_logout(guest_site, monkeypatch):
    engine, _, _ = guest_site
    invalidations = []
    monkeypatch.setattr(management, "_ai_pi_invalidate",
                        lambda user_id, **kwargs: invalidations.append((user_id, kwargs)))
    client = guest_client()
    marker = settings.session_cookie_name + "_guest_resume"
    client.cookies.set(settings.session_cookie_name + "_guest_used", "1",
                       domain="gateway.example", path="/")
    guest = start(client)

    client.cookies.delete(settings.session_cookie_name, domain="gateway.example", path="/")
    resumed = start(client)
    assert resumed["id"] == guest["id"]
    assert resumed["trial_ends_at"] == guest["trial_ends_at"]

    old_token = client.cookies.get(settings.session_cookie_name)
    assert client.post("/api/auth/logout").status_code == 204
    assert str(invalidations[0][0]) == guest["id"]
    assert invalidations[0][1]["revoke_login"] is True
    assert client.get("/api/auth/me").status_code == 401

    resume_token = client.cookies.get(marker)
    old_client = guest_client()
    old_client.cookies.set(settings.session_cookie_name, old_token)
    old_client.cookies.set(marker, old_token)
    assert old_client.get("/api/auth/me").status_code == 401
    assert old_client.post("/api/auth/guest", json={"language": "ar"}).status_code == 410

    monkeypatch.setattr(management, "_ai_guest_default", lambda db: None)
    assert guest_client().post("/api/auth/guest", json={"language": "ar"}).status_code == 503
    resumed = start(client)
    assert resumed["id"] == guest["id"]
    assert resumed["trial_ends_at"] == guest["trial_ends_at"]
    assert client.cookies.get(settings.session_cookie_name) != old_token
    reused = guest_client()
    reused.cookies.set(marker, resume_token)
    assert reused.post("/api/auth/guest", json={"language": "ar"}).status_code == 410

    assert client.post("/api/auth/logout").status_code == 204
    assert invalidations[0][1]["session_id"] != invalidations[1][1]["session_id"]
    with Session(engine) as db:
        user = db.scalar(select(User).where(User.username == guest["username"]))
        user.trial_ends_at = datetime.now(timezone.utc) - timedelta(seconds=1)
        db.commit()
    assert client.post("/api/auth/guest", json={"language": "ar"}).status_code == 410


def test_guest_resume_cookie_survives_browser_close_before_and_after_signout(guest_site):
    marker = settings.session_cookie_name + "_guest_resume"
    with guest_client() as browser:
        guest = start(browser)
        request = {"source_type": "template", "template": "aden-cafe-demo", "project_name": "Aden Café"}
        response = browser.post("/api/projects", json=request)
        assert response.status_code == 201
        workspace = f'/api/workspaces/{response.json()["workspace"]["id"]}'
        persistent = {cookie.name: cookie for cookie in browser.cookies.jar if not cookie.discard}
        assert set(persistent) == {marker}

    with guest_client() as reopened:
        reopened.cookies.jar.set_cookie(persistent[marker])
        assert reopened.get("/api/auth/me").status_code == 401
        assert start(reopened)["id"] == guest["id"]
        assert reopened.get(workspace).status_code == 200
        assert reopened.post("/api/auth/logout").status_code == 204
        signed_out = {cookie.name: cookie for cookie in reopened.cookies.jar if not cookie.discard}
        assert set(signed_out) == {marker}
        assert signed_out[marker].expires == persistent[marker].expires
        assert signed_out[marker].value != persistent[marker].value

    with guest_client() as reopened:
        reopened.cookies.jar.set_cookie(signed_out[marker])
        assert reopened.get(workspace).status_code == 401
        resumed = start(reopened)
        assert resumed["id"] == guest["id"]
        assert resumed["trial_ends_at"] == guest["trial_ends_at"]
        assert reopened.get(workspace + "/preview").status_code == 200



def test_guest_resume_cookie_uses_http_date_with_postgres_timezone():
    user = SimpleNamespace(trial_started_at=datetime.now(ZoneInfo("Etc/UTC")))
    response = Response()
    auth.set_guest_resume_cookie(response, user, "fixture-resume-value")
    cookie = response.headers["set-cookie"]
    assert "expires=" in cookie and " GMT" in cookie
    assert "HttpOnly" in cookie



def test_guest_migrates_live_legacy_cookie_and_replaces_only_expired_legacy_cookie(guest_site):
    engine, _, _ = guest_site
    legacy = settings.session_cookie_name + "_guest_used"
    marker = settings.session_cookie_name + "_guest_resume"
    client = guest_client()
    guest = start(client)
    token = client.cookies.get(marker)

    migrating = guest_client()
    migrating.cookies.set(legacy, token, domain="gateway.example", path="/")
    assert start(migrating)["id"] == guest["id"]
    assert migrating.cookies.get(legacy) is None
    assert migrating.cookies.get(marker) == token

    with Session(engine) as db:
        expired = datetime.now(timezone.utc) - timedelta(seconds=1)
        old = db.scalar(select(User).where(User.username == guest["username"]))
        old.trial_ends_at = expired
        db.execute(update(AuthSession).where(AuthSession.user_id == old.id).values(expires_at=expired))
        db.commit()
    assert migrating.post("/api/auth/guest", json={"language": "ar"}).status_code == 410

    older_browser = guest_client()
    older_browser.cookies.set(legacy, token, domain="gateway.example", path="/")
    replacement = start(older_browser)
    assert replacement["id"] != guest["id"]
    assert older_browser.cookies.get(legacy) is None
    assert start(older_browser)["id"] == replacement["id"]
