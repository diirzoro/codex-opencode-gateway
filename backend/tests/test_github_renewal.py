from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from unittest.mock import MagicMock
import pytest
from fastapi import HTTPException
from app.services import github
from app import database

def connection(**overrides):
    now=datetime.now(timezone.utc)
    fields=dict(id="connection",user_id="owner",suspended=False,user_token="old",
                token_expires_at=now-timedelta(minutes=1),refresh_token=None,
                refresh_token_expires_at=None)
    fields.update(overrides)
    return SimpleNamespace(**fields)

def test_legacy_expired_requires_same_account_authorization(monkeypatch):
    monkeypatch.setattr(github.credentials,"decrypt",lambda x:x)
    with pytest.raises(HTTPException) as exc:
        github.installation_token(connection())
    assert exc.value.status_code==403

def test_valid_token_does_not_refresh(monkeypatch):
    monkeypatch.setattr(github.credentials,"decrypt",lambda x:x)
    refresh=MagicMock(side_effect=AssertionError("unexpected refresh"))
    monkeypatch.setattr(github,"_renew_user_token",refresh)
    assert github.installation_token(connection(token_expires_at=datetime.now(timezone.utc)+timedelta(hours=1)))=="old"

def test_suspended_connection_never_renews(monkeypatch):
    refresh=MagicMock(side_effect=AssertionError("unexpected refresh"))
    monkeypatch.setattr(github,"_renew_user_token",refresh)
    with pytest.raises(HTTPException):
        github.installation_token(connection(suspended=True,refresh_token="refresh"))

def test_expired_token_dispatches_refresh(monkeypatch):
    renew=MagicMock(return_value="new")
    monkeypatch.setattr(github,"_renew_user_token",renew)
    row=connection(refresh_token="refresh")
    assert github.installation_token(row)=="new"
    renew.assert_called_once_with(row)

def test_rotation_persists_both_encrypted_tokens(monkeypatch):
    # Mock the transaction and provider; never access production or GitHub.
    import uuid
    row=connection(id=uuid.uuid4(),user_id=uuid.uuid4(),refresh_token="enc:refresh")
    db=MagicMock()
    db.scalar.return_value=row
    session=MagicMock()
    session.__enter__.return_value=db
    monkeypatch.setattr(database,"SessionLocal",lambda:session)
    monkeypatch.setattr(github.github_app_config,"effective",lambda *a:SimpleNamespace(
        github_web_base="https://github.com",github_client_id="client",github_client_secret="secret"))
    monkeypatch.setattr(github,"require_configured",lambda cfg:None)
    monkeypatch.setattr(github.credentials,"decrypt",lambda x:x.removeprefix("enc:"))
    monkeypatch.setattr(github.credentials,"encrypt",lambda x:"enc:"+x)
    client=MagicMock()
    client.__enter__.return_value=client
    client.post.return_value.status_code=200
    client.post.return_value.json.return_value=dict(access_token="new",refresh_token="rotated",
        expires_in=28800,refresh_token_expires_in=100000)
    monkeypatch.setattr(github.httpx,"Client",lambda **kw:client)
    assert github.installation_token(row)=="new"
    assert row.user_token=="enc:new"
    assert row.refresh_token=="enc:rotated"
    assert row.token_expires_at>datetime.now(timezone.utc)
    db.commit.assert_called_once()
    assert client.post.call_args.kwargs["data"]["grant_type"]=="refresh_token"
