from dataclasses import replace
from datetime import datetime, timezone

import pytest
from cryptography.fernet import Fernet
from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, select
from sqlalchemy.orm import Session
from sqlalchemy.pool import StaticPool

from app.config import settings
from app.database import Base, get_db
from app.models import AccountAudit, User
from app.routes import admin, auth
from app.security.passwords import hash_password
from app.services import credentials, email_verification


@pytest.fixture
def signup(monkeypatch):
    engine = create_engine('sqlite://', poolclass=StaticPool,
                           connect_args={'check_same_thread': False})
    Base.metadata.create_all(engine)
    app = FastAPI()
    app.include_router(auth.router)
    app.include_router(admin.router)

    def test_db():
        with Session(engine) as db:
            yield db

    app.dependency_overrides[get_db] = test_db
    codes = {}
    monkeypatch.setattr(email_verification, 'smtp_ready', lambda db: True)
    monkeypatch.setattr(credentials, 'settings', replace(
        credentials.settings, credentials_encryption_key=Fernet.generate_key().decode('ascii'),
    ))
    monkeypatch.setattr(email_verification, 'send_code',
                        lambda email, code, db: codes.update({email: code}))
    now = datetime.now(timezone.utc)
    password = 'Signup-Test-9!'
    with Session(engine) as db:
        db.add(User(username='qa-admin', email='admin@example.com', role='admin',
                    password_hash=hash_password(password), phone='', postal_code='',
                    trial_started_at=now, trial_ends_at=now))
        db.commit()
    account = {'username': 'pending-user', 'email': 'new-user@example.com',
               'password': password, 'phone': '2025550147', 'postal_code': '+1'}
    with TestClient(app, base_url='https://testserver') as customer, TestClient(
        app, base_url='https://testserver'
    ) as manager:
        assert manager.post('/api/auth/login', json={
            'identity': 'qa-admin', 'password': password,
        }).status_code == 200
        yield customer, manager, account, codes, engine
    engine.dispose()


def test_failed_email_keeps_account_visible_and_allows_a_later_retry(signup, monkeypatch):
    customer, manager, account, codes, _ = signup
    with monkeypatch.context() as mail:
        def fail_delivery(email, code, db):
            raise HTTPException(503, 'provider unavailable')

        mail.setattr(email_verification, 'send_code', fail_delivery)
        registered = customer.post('/api/auth/register', json=account)
    assert registered.status_code == 201
    assert registered.json() == {'status': 'pending_email', 'email': account['email'], 'sent': False}
    assert settings.session_cookie_name not in customer.cookies
    users = manager.get('/api/admin/users').json()
    pending = next(user for user in users if user['email'] == account['email'])
    assert pending['status'] == 'pending_email'
    assert pending['trial_remaining_days'] == 0

    login = {'identity': account['username'], 'password': account['password']}
    assert customer.post('/api/auth/login', json=login).status_code == 403
    assert customer.post('/api/auth/pending/resend-code', json={'email': account['email']}).status_code == 422
    resent = customer.post('/api/auth/resend-verification', json=login)
    assert resent.status_code == 200
    verified = customer.post('/api/auth/verify-email-code', json={
        'challenge_id': resent.json()['verification_challenge'], 'code': codes[account['email']],
    })
    assert verified.status_code == 200
    assert verified.json()['status'] == 'active'
    assert verified.json()['trial_remaining_days'] == 30


def test_manual_activation_is_admin_only_and_cannot_restart_an_active_trial(signup):
    customer, manager, account, codes, engine = signup
    registered = customer.post('/api/auth/register', json=account)
    assert registered.status_code == 201
    users = manager.get('/api/admin/users').json()
    pending = next(user for user in users if user['email'] == account['email'])
    path = '/api/admin/users/' + pending['id']
    activation = path + '/activate-without-email'
    assert customer.post(activation).status_code == 401
    assert manager.patch(path, json={'status': 'active'}).status_code == 409
    activated = manager.post(activation)
    assert activated.status_code == 200
    assert activated.json()['status'] == 'active'
    assert activated.json()['trial_remaining_days'] == 30
    assert manager.post(activation).status_code == 409

    assert customer.post('/api/auth/verify-email-code', json={
        'challenge_id': registered.json()['verification_challenge'], 'code': codes[account['email']],
    }).status_code == 400
    assert customer.post('/api/auth/login', json={
        'identity': account['email'], 'password': account['password'],
    }).status_code == 200
    assert customer.post(activation).status_code == 403

    with Session(engine) as db:
        entry = db.scalars(select(AccountAudit).where(
            AccountAudit.action == 'account.admin_activated_without_email',
        )).one()
        assert str(entry.subject_id) == pending['id']
        assert db.get(User, entry.actor_id).username == 'qa-admin'


def test_admin_creates_active_customer_with_real_plan_limits_and_no_payment(signup):
    from datetime import timedelta

    from app.models import PaymentOrder, Plan
    from app.services.entitlements import access_payload
    from app.services.preview_npm_cache import user_dependency_limits
    from app.services.storage_policy import quota_mb

    customer, manager, account, codes, engine = signup
    with Session(engine) as db:
        plan = Plan(name='Gateway Plus', code='gateway_250', price_cents=500,
                    storage_mb=250, duration_days=30)
        db.add(plan)
        db.flush()
        plan_id = plan.id
        db.commit()
    payload = {**account, 'plan_id': plan_id, 'plan_days': 2}
    assert customer.post('/api/admin/users', json=payload).status_code == 401
    created = manager.post('/api/admin/users', json=payload)
    assert created.status_code == 201
    assert created.json()['status'] == 'active'
    assert created.json()['trial_remaining_days'] == 0
    assert not codes
    assert customer.post('/api/auth/login', json={
        'identity': account['username'], 'password': account['password'],
    }).status_code == 200
    grant_path = '/api/admin/users/' + created.json()['id'] + '/admin-plan'
    assert customer.put(grant_path, json={'plan_id': None}).status_code == 403

    with Session(engine) as db:
        user = db.scalar(select(User).where(User.username == account['username']))
        assert user.admin_plan_id == plan_id
        access = access_payload(db, user)
        assert access['allowed'] and access['kind'] == 'admin_plan'
        assert access['remaining_days'] == 2
        assert not access['paid_access']['active']
        assert quota_mb(db, user.id) == 250
        assert user_dependency_limits(db, user) == (640, 40)
        assert list(db.scalars(select(PaymentOrder))) == []
        assert not access_payload(db, user, now=datetime.now(timezone.utc) + timedelta(days=3))['allowed']

    assert manager.put(grant_path, json={'plan_id': None}).status_code == 200
    with Session(engine) as db:
        user = db.scalar(select(User).where(User.username == account['username']))
        assert not access_payload(db, user)['allowed']
        assert quota_mb(db, user.id) == 50


def test_admin_upgrade_overrides_existing_paid_access_without_rewriting_it(signup):
    from datetime import timedelta

    from app.models import PaymentOrder, Plan, Subscription
    from app.services.entitlements import access_payload
    from app.services.preview_npm_cache import user_dependency_limits
    from app.services.storage_policy import quota_mb

    _, manager, account, _, engine = signup
    created = manager.post('/api/admin/users', json=account)
    assert created.status_code == 201
    with Session(engine) as db:
        user = db.scalar(select(User).where(User.username == account['username']))
        basic = Plan(name='Basic', code='gateway_100', price_cents=200, storage_mb=100, duration_days=30)
        plus = Plan(name='Plus', code='gateway_250', price_cents=500, storage_mb=250, duration_days=30)
        db.add_all([basic, plus])
        db.flush()
        basic_id, plus_id = basic.id, plus.id
        user.plan_id = basic_id
        db.add(Subscription(user_id=user.id, plan_id=basic_id, status='active',
                            current_period_end=datetime.now(timezone.utc) + timedelta(days=14)))
        db.add(PaymentOrder(user_id=user.id, plan_id=basic_id, plan_name='Basic',
                            method_label='Local fixture', amount_cents=200, currency='USD',
                            duration_days=30, status='paid'))
        db.commit()
    path = '/api/admin/users/' + created.json()['id']
    assert manager.patch(path, json={'plan_id': plus_id}).status_code == 200
    with Session(engine) as db:
        user = db.scalar(select(User).where(User.username == account['username']))
        state = access_payload(db, user)
        assert state['kind'] == 'admin_plan' and state['admin_plan']['plan_id'] == plus_id
        assert quota_mb(db, user.id) == 250
        assert user_dependency_limits(db, user) == (640, 40)
        assert state['paid_access']['plan_id'] == basic_id
        assert db.scalars(select(PaymentOrder)).one().plan_id == basic_id
        assert user.plan_id == basic_id
    assert manager.put(path + '/admin-plan', json={'plan_id': None}).status_code == 200
    with Session(engine) as db:
        user = db.scalar(select(User).where(User.username == account['username']))
        assert quota_mb(db, user.id) == 100
