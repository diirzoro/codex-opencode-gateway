"""Regression coverage for the separate anonymous, write-only feedback route."""
from fastapi import FastAPI
from fastapi.testclient import TestClient
from app.routes import management, traffic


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
    client = TestClient(app)
    path = "/api/public/feedback"
    headers = {"origin": "http://testserver", "sec-fetch-site": "same-origin"}

    for category in ("suggestion", "complaint"):
        response = client.post(path, headers=headers, json={
            "category": category, "message": "  A helpful visitor message.  "
        })
        assert response.status_code == 201
        assert response.json() == {"accepted": True}
        assert db.messages[-1].user_id is None
        assert db.messages[-1].category == category
        assert db.messages[-1].message == "A helpful visitor message."
    assert db.committed == 2

    for payload in (
        {"category": "other", "message": "A helpful visitor message."},
        {"category": "suggestion", "message": "short"},
        {"category": "suggestion", "message": " " * 20},
        {"category": "suggestion", "message": "x" * 4001},
        {"category": "complaint", "message": "invalid\x00message"},
        {"category": "complaint", "message": "A helpful visitor message.", "user_id": "fake"},
    ):
        assert client.post(path, headers=headers, json=payload).status_code == 422
    assert client.post(path, headers=headers, content="x" * 24001,
                       ).status_code == 415
    assert client.post(path, headers={**headers, "content-type": "application/json"},
                       content="x" * 24001).status_code == 413
    assert client.post(path, json={"category": "suggestion", "message": "A helpful visitor message."}).status_code == 403
    assert client.post(path, headers={**headers, "origin": "https://elsewhere.example"},
                       json={"category": "suggestion", "message": "A helpful visitor message."}).status_code == 403
    assert client.get(path).status_code == 405
    assert client.get("/api/support/feedback").status_code == 401
    assert client.get("/api/admin/support/feedback").status_code == 401
    assert db.committed == 2

    db.count = 30
    assert client.post(path, headers=headers, json={
        "category": "suggestion", "message": "A helpful visitor message."
    }).status_code == 429
    assert db.committed == 2
