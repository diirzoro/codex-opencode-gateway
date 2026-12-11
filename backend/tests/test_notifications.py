"""Notification feed integration tests with separate synthetic accounts and sessions."""
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from uuid import uuid4

import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, func, select, text
from sqlalchemy.orm import sessionmaker

from app.database import Base, get_db
from app.main import app
from app.models import (AccountAudit, AiProviderCatalog, AiProviderModel, AiUserConnection,
                        AuthSession, ExecutionEvent, GithubConnection, HomepageItem, Plan,
                        PlatformPolicy, PreviewRuntimeLease, Project, Subscription, User,
                        Workspace, WorkspaceSession)
from app.config import settings
from app.routes import management
from app.security.sessions import hash_session_token
from app.services import notification_alerts, preview_package_approval


@pytest.fixture
def records(tmp_path, monkeypatch):
    engine = create_engine(f"sqlite:///{tmp_path / 'notifications.db'}")
    Base.metadata.create_all(engine)
    sessions = sessionmaker(engine, autoflush=False, expire_on_commit=False)
    monkeypatch.setattr(preview_package_approval, "settings", SimpleNamespace(runtime_root=tmp_path / "runtime"))
    stamp = datetime.now(timezone.utc)

    with sessions() as db:
        ids = {}
        for name, role, ends in [
            ("customer-a", "customer", 20), ("customer-b", "customer", -1),
            ("owner", "owner", 20), ("admin", "admin", 20),
        ]:
            account = User(username=name, email=f"{name}@example.test", password_hash="unused",
                phone="", postal_code="", role=role, created_at=stamp - timedelta(days=20),
                trial_started_at=stamp - timedelta(days=20), trial_ends_at=stamp + timedelta(days=ends))
            db.add(account)
            db.flush()
            ids[name] = account.id
            for token in [name, name + "-another-device"]:
                db.add(AuthSession(user_id=account.id, token_hash=hash_session_token(token),
                    expires_at=stamp + timedelta(days=1), created_at=stamp))
        db.commit()

    def session_dependency():
        with sessions() as db:
            yield db

    monkeypatch.setitem(app.dependency_overrides, get_db, session_dependency)
    yield SimpleNamespace(sessions=sessions, ids=ids, stamp=stamp)
    engine.dispose()


def client(account):
    cookies = {settings.session_cookie_name: account} if account else {}
    return TestClient(app, base_url="https://testserver", cookies=cookies)


def audit(records, account, action):
    with records.sessions() as db:
        row = AccountAudit(subject_id=records.ids[account], action=action)
        db.add(row)
        db.commit()
        return f"audit:{row.id}"


def feed(browser):
    response = browser.get("/api/notifications")
    assert response.status_code == 200, response.text
    assert response.headers["cache-control"] == "no-store"
    data = response.json()
    assert data["unread_total"] == sum(item["unread"] for item in data["items"] + data["alerts"])
    return data


def test_read_snapshot_is_owned_idempotent_and_shared_across_devices(records):
    own = audit(records, "customer-a", "support.feedback_reply")
    other = audit(records, "customer-b", "billing.payment_confirmed")
    hidden = audit(records, "customer-a", "support.feedback_attempt")
    audit(records, "customer-b", "account.registered_pending")

    with client("customer-a") as a, client("customer-a-another-device") as second, \
         client("customer-b") as b, client("admin") as admin, client(None) as guest:
        snapshot = feed(a)
        assert [row["key"] for row in snapshot["items"]] == [own]
        admin_keys = {row["key"] for row in feed(admin)["items"]}
        assert {own, other, hidden} < admin_keys
        assert guest.get("/api/notifications").status_code == 401
        assert guest.post("/api/notifications/read", json={"keys": [own]}).status_code == 401
        assert a.post("/api/notifications/read", json={"keys": [own]},
                      headers={"Origin": "https://another.example"}).status_code == 403

        new = audit(records, "customer-a", "billing.payment_rejected")
        keys = [row["key"] for row in snapshot["items"] + snapshot["alerts"] if row["unread"]]
        for _ in range(2):
            assert a.post("/api/notifications/read", json={"keys": keys + [hidden, other]}).status_code == 204
        assert {i["key"]: i["unread"] for i in feed(second)["items"]} == {own: False, new: True}
        assert {i["key"]: i["unread"] for i in feed(b)["items"]} == {other: True}
        assert next(row for row in feed(admin)["items"] if row["key"] == own)["unread"]
        with records.sessions() as db:
            assert db.scalar(select(func.count()).select_from(AccountAudit).where(
                AccountAudit.action.startswith("notify.read:"))) == 1
        assert all(not row["action"].startswith("notify.read:") for row in a.get("/api/account/logs").json())


def test_publication_lists_only_currently_accessible_models(records, monkeypatch):
    monkeypatch.setattr(management.credentials, "available", lambda: True)
    monkeypatch.setattr(management, "_ai_pi_invalidate", lambda: None)
    with records.sessions() as db:
        owner = db.get(User, records.ids["owner"])
        db.add_all([
            PlatformPolicy(id=1),
            AiProviderCatalog(id="sample", name="Example provider"),
            AiProviderModel(provider_id="sample", model_id="one", name="Model One", active=True),
            AiProviderModel(provider_id="sample", model_id="two", name="Model Two", active=True),
            AiUserConnection(user_id=owner.id, provider_id="sample", ciphertext="not returned",
                             last4="0000", verified_at=records.stamp),
        ])
        db.commit()

    with client("customer-a") as a, client("customer-b") as b, client("owner") as admin:
        published = admin.put("/api/admin/ai-defaults/sample", json={"model_ids": ["one", "two"]})
        assert published.status_code == 200, published.text
        with records.sessions() as db:
            db.get(AiProviderModel, ("sample", "two")).active = False
            db.commit()
        visible, = feed(a)["items"]
        assert visible["details"] == {"provider": "Example provider", "models": ["Model One"], "model_count": 1}
        assert feed(b)["items"] == []
        assert feed(admin)["items"][0]["details"]["model_count"] == 2
        assert "ciphertext" not in a.get("/api/notifications").text
        with records.sessions() as db:
            db.scalar(select(AiUserConnection)).auth_status = "suspended"
            db.commit()
        assert feed(a)["items"] == []


def test_each_alert_source_and_partial_failure(records):
    user = records.ids["customer-a"]
    stamp = records.stamp
    with records.sessions() as db:
        plan = Plan(code="test", name="Notification test", price_cents=100, duration_days=30)
        project = Project(user_id=user, name="Test", source_type="blank")
        db.add_all([plan, project])
        db.flush()
        workspace = Workspace(project_id=project.id, user_id=user)
        db.add(workspace)
        db.flush()
        session = WorkspaceSession(workspace_id=workspace.id, user_id=user, opencode_session_id="fixture")
        db.add(session)
        db.flush()
        db.add_all([
            Subscription(user_id=user, plan_id=plan.id, status="active", current_period_end=stamp + timedelta(days=1)),
            GithubConnection(user_id=user, installation_id=123, account_login="fixture",
                             refresh_token="secret", refresh_token_expires_at=stamp + timedelta(days=1)),
            PreviewRuntimeLease(user_id=user, workspace_id=workspace.id, state="failed", last_user_activity_at=stamp),
            ExecutionEvent(session_id=session.id, kind="failed"),
            HomepageItem(item_type="announcement", title_en="Maintenance", title_ar="صيانة"),
        ])
        db.commit()

    with client("customer-a") as a, client("customer-b") as b:
        alerts = feed(a)["alerts"]
        assert {row["category"] for row in alerts} == {"billing", "github", "preview", "platform"}
        assert len(alerts) == 5
        assert {row["category"] for row in feed(b)["alerts"]} == {"billing", "platform"}
        with records.sessions() as db:
            db.execute(text("DROP TABLE github_connections"))
            db.commit()
        partial = feed(a)
        assert partial["unavailable"] == ["github"]
        assert len(partial["alerts"]) == 4
        assert a.post("/api/notifications/read", json={"keys": [partial["alerts"][0]["key"]]}).status_code == 204


def test_package_queue_and_preview_outcomes(records):
    workspace_id = uuid4()
    owner_id = records.ids["customer-a"]
    digest = "a" * 64
    with preview_package_approval._locked() as root:
        preview_package_approval._write(root / f"{workspace_id}.json", {
            "workspace_id": str(workspace_id), "user_id": str(owner_id), "state": "pending",
            "source_digest": digest, "requested_at": records.stamp.timestamp(),
        })
    with client("customer-a") as a, client("customer-b") as b, client("owner") as admin:
        assert any(row["category"] == "packages" for row in feed(admin)["alerts"])
        assert all(row["category"] != "packages" for row in feed(a)["alerts"])
        path = f"/api/admin/preview-package-requests/{workspace_id}/reject"
        payload = {"source_digest": digest, "confirm": True}
        assert a.post(path, json=payload).status_code == 403
        assert admin.post(path, json=payload).json()["state"] == "rejected"
        assert admin.post(path, json=payload).json()["state"] == "rejected"
        assert any(row["category"] == "packages" for row in feed(a)["alerts"])
        assert all(row["category"] != "packages" for row in feed(b)["alerts"])
        with records.sessions() as db:
            for _ in range(2):
                notification_alerts.record_preview_outcome(db, owner_id, workspace_id,
                    error=HTTPException(503, "Synthetic failure"))
            notification_alerts.record_preview_outcome(db, owner_id, workspace_id, result={"state": "running"})
        assert [row["title_en"] for row in feed(a)["items"]] == ["Preview is running again", "Preview failed"]
        assert feed(b)["items"] == []


def test_notification_script_is_served_and_versioned():
    with client(None) as browser:
        html = browser.get("/").text
        version = html.split('src="notifications.js?v=', 1)[1].split('"', 1)[0]
        asset = browser.get(f"/notifications.js?v={version}")
        assert asset.status_code == 200
        assert "immutable" in asset.headers["cache-control"]
        assert "syncGatewayNotifications" in asset.text
