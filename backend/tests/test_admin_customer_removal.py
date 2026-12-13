from datetime import datetime, timedelta, timezone

import pytest
from fastapi import HTTPException
from sqlalchemy import create_engine, event, select
from sqlalchemy.orm import Session

from app.database import Base
from app.models import PaymentOrder, Plan, Project, Subscription, User, Workspace
from app.routes import admin, management


@pytest.fixture
def accounts(monkeypatch):
    engine = create_engine("sqlite://")

    @event.listens_for(engine, "connect")
    def enable_foreign_keys(connection, _):
        connection.execute("PRAGMA foreign_keys=ON")

    monkeypatch.setattr(management, "_ai_pi_invalidate", lambda *args, **kwargs: None)
    Base.metadata.create_all(engine)
    now = datetime.now(timezone.utc)
    with Session(engine, expire_on_commit=False) as db:
        def account(username, role):
            return User(username=username, email=f"{username}@example.test",
                        password_hash="fixture", phone="", postal_code="", status="active",
                        role=role, trial_started_at=now, trial_ends_at=now + timedelta(days=7))

        owner, customer = account("test-admin", "admin"), account("test-client", "customer")
        plan = Plan(code="customer-removal", name="Example", price_cents=1000,
                    currency="USD", duration_days=30)
        db.add_all([owner, customer, plan])
        db.commit()
        yield db, owner, customer, plan, now


def remove(db, owner, customer, expected):
    return admin.permanently_delete_user(customer.id, admin.PermanentUserDelete(
        confirm_username=customer.username, confirmation="DELETE PERMANENTLY",
        expected_outcome=expected,
    ), owner, db)


def add_project(db, customer, *, archived_at=None):
    project = Project(user_id=customer.id, source_type="blank", name="Customer project",
                      archived_at=archived_at)
    db.add(project)
    db.flush()
    db.add(Workspace(project_id=project.id, user_id=customer.id))
    db.commit()
    return project


def add_order(db, customer, plan, status):
    order = PaymentOrder(user_id=customer.id, plan_id=plan.id, plan_name=plan.name,
                         method_label="Example", amount_cents=1000, currency="USD",
                         duration_days=30, status=status)
    db.add(order)
    db.commit()
    return order


def test_projectless_trial_is_deleted_without_prior_archival(accounts):
    db, owner, customer, plan, now = accounts
    db.add(Subscription(user_id=customer.id, status="trial", started_at=now,
                        current_period_end=now + timedelta(days=7)))
    db.commit()
    assert admin.customer_removal(customer.id, owner, db) == {
        "outcome": "deleted", "active_projects": 0, "active_payments": False,
    }
    assert remove(db, owner, customer, "deleted")["database_row_deleted"]
    assert db.get(User, customer.id) is None


@pytest.mark.parametrize("projects, payment", [(True, False), (False, True), (True, True)])
def test_active_projects_or_pending_payment_allow_archival_only(accounts, projects, payment):
    db, owner, customer, plan, now = accounts
    project = add_project(db, customer) if projects else None
    order = add_order(db, customer, plan, "pending_review") if payment else None
    if order:
        order.archived_at = now
        db.commit()
    expected = {"outcome": "archived", "active_projects": int(projects), "active_payments": payment}
    assert admin.customer_removal(customer.id, owner, db) == expected
    with pytest.raises(HTTPException) as error:
        remove(db, owner, customer, "deleted")
    assert error.value.detail["code"] == "customer_removal_changed"
    result = remove(db, owner, customer, "archived")
    assert all(result[key] == value for key, value in expected.items())
    assert db.get(User, customer.id).status == "archived"
    if project:
        assert db.get(Project, project.id).archived_at is None
        assert db.scalar(select(Workspace).where(Workspace.project_id == project.id))
    if order:
        assert db.get(PaymentOrder, order.id).status == "pending_review"


def test_paid_subscription_alone_allows_archival_only(accounts):
    db, owner, customer, plan, now = accounts
    db.add(Subscription(user_id=customer.id, plan_id=plan.id, status="active",
                        started_at=now, current_period_end=now + timedelta(days=7)))
    db.commit()
    assert admin.customer_removal(customer.id, owner, db) == {
        "outcome": "archived", "active_projects": 0, "active_payments": True,
    }
    assert remove(db, owner, customer, "archived")["archived"]


def test_inactive_history_retains_anonymous_reference(accounts):
    db, owner, customer, plan, now = accounts
    original_name = customer.username
    project = add_project(db, customer, archived_at=now)
    order = add_order(db, customer, plan, "paid")
    assert admin.customer_removal(customer.id, owner, db) == {
        "outcome": "identity_released", "active_projects": 0, "active_payments": False,
    }
    result = remove(db, owner, customer, "identity_released")
    assert result["released"] and not result["database_row_deleted"]
    db.expire_all()
    assert db.get(PaymentOrder, order.id).user_id == customer.id
    assert db.get(Project, project.id).user_id == customer.id
    assert db.get(User, customer.id).status == "identity_released"
    assert db.scalar(select(User).where(User.username == original_name)) is None
