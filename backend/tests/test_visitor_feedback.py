"""Regression coverage for the anonymous, write-only feedback route."""
from fastapi import FastAPI
from fastapi.testclient import TestClient
from app.routes import management, traffic
from app.services import email_delivery


class FakeDB:
    def __init__(self):
        self.messages = []
        self.count = 0
        self.committed = 0

    def execute(self, statement):
        return None

    def scalar(self, statement):
        return self.count

    def add(self, record):
        self.messages.append(record)

    def commit(self):
        self.committed += 1


def test_visitor_feedback(monkeypatch):
    db = FakeDB()
    app = FastAPI()
    app.include_router(management.router)
    app.dependency_overrides[management.get_db] = lambda: db
    monkeypatch.setattr(traffic, "_windows", {})

    def no_automatic_email(*args, **kwargs):
        raise AssertionError("Visitor submissions must not send email")
    monkeypatch.setattr(email_delivery, "send", no_automatic_email)

    client = TestClient(app)
    path = "/api/public/feedback"
    headers = {"origin": "http://testserver", "sec-fetch-site": "same-origin"}
    valid = {"category": "suggestion", "email": "visitor@example.com",
             "message": "A helpful visitor message."}

    for category in ("suggestion", "complaint"):
        response = client.post(path, headers=headers, json={
            **valid, "category": category, "message": "  A helpful visitor message.  "
        })
        assert response.status_code == 201
        assert response.json() == {"accepted": True}
        assert db.messages[-1].user_id is None
        assert db.messages[-1].visitor_email == "visitor@example.com"
        assert db.messages[-1].category == category
        assert db.messages[-1].message == "A helpful visitor message."
    assert db.committed == 2

    for payload in (
        {**valid, "category": "other"},
        {**valid, "message": "short"},
        {**valid, "message": " " * 20},
        {**valid, "message": "x" * 4001},
        {**valid, "message": "invalid\x00message"},
        {**valid, "user_id": "fake"},
        {**valid, "attachment": "anything"},
        {**valid, "email": "invalid"},
        {**valid, "email": "Name <visitor@example.com>"},
        {**valid, "email": "visitor@example.com\r\nBcc: another@example.com"},
        {**valid, "email": "visitor@invalid"},
        {"category": "complaint", "message": "Missing email address."},
        {**valid, "message": "Please see https://example.com"},
        {**valid, "message": "Please see www.example.com"},
        {**valid, "message": "Please see example.org/path"},
        {**valid, "message": "Please see example。com"},
        {**valid, "message": "Here is a data:text/plain;base64,abcd"},
    ):
        assert client.post(path, headers=headers, json=payload).status_code == 422
    assert client.post(path, headers=headers, files={"file": ("test.txt", b"data")}).status_code == 415
    assert client.post(path, headers={**headers, "content-type": "application/json"},
                       content="x" * 24001).status_code == 413
    assert client.post(path, json=valid).status_code == 403
    assert client.post(path, headers={**headers, "origin": "https://elsewhere.example"},
                       json=valid).status_code == 403
    assert client.get(path).status_code == 405
    assert client.get("/api/support/feedback").status_code == 401
    assert client.get("/api/admin/support/feedback").status_code == 401
    assert db.committed == 2

    db.count = 30
    assert client.post(path, headers=headers, json=valid).status_code == 429
    assert db.committed == 2


def test_link_policy_keeps_common_source_filenames():
    assert not management.visitor_message_has_link("لا أستطيع حفظ index.html بعد التعديل")
    assert not management.visitor_message_has_link("The app.js file reports an error.")
    for message in ("https://example.com", "www.example.com", "example.com/",
                    "example。com", "example．com", "ex\u200bample.com",
                    "http://127.0.0.1:8000", "ftp://example.net",
                    "example.com:443", "مثال.شبكة", "mailto:visitor@example.com"):
        assert management.visitor_message_has_link(message)
