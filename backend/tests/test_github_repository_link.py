from types import SimpleNamespace
from datetime import datetime, timezone
from app.routes.github import _group_repository_links


def test_duplicate_repository_links_grouped_per_owner():
    def project(id, owner, detached=None):
        return SimpleNamespace(id=id, user_id=owner, github_repository_id=123,
            repository="owner/repo", name=id, remote_branch="main",
            repository_detached_at=detached, archived_at=None)
    rows = _group_repository_links([project("a", "owner1"), project("b", "owner1"),
        project("c", "owner1"), project("d", "owner2")])
    assert len(rows) == 2
    assert rows[0]["project_count"] == 3
    assert rows[0]["project_ids"] == ["a", "b", "c"]
    assert rows[0]["detached"] is False
    assert rows[1]["project_count"] == 1


def test_group_prefers_active_project():
    stamp = datetime.now(timezone.utc)
    def project(id, detached):
        return SimpleNamespace(id=id, user_id="owner", github_repository_id=123,
            repository="owner/repo", name=id, remote_branch="main",
            repository_detached_at=detached, archived_at=None)
    assert _group_repository_links([project("old", stamp), project("new", None)])[0]["project_id"] == "new"
