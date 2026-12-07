"""Preview unit tests must never touch the deployed worker's job directory."""
import pytest

@pytest.fixture(autouse=True)
def isolated_preview_jobs(request, monkeypatch, tmp_path_factory):
    if request.node.path.name not in {
        "test_preview_resource_guards.py", "test_preview_autobuild.py",
        "test_preview_node_postgres.py",
    }:
        return
    from app.services import preview_worker_server
    jobs = tmp_path_factory.mktemp("preview-jobs")
    monkeypatch.setattr(preview_worker_server, "JOB_ROOT", jobs)
