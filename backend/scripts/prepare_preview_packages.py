"""Host operator command. Populate the shared cache for one approved workspace."""

import argparse
import io
import json
import uuid

from fastapi import HTTPException

from app.database import SessionLocal
from app.models import User, Workspace
from app.services import preview, preview_npm_cache, preview_snapshot


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("workspace_id", type=uuid.UUID)
    args = parser.parse_args()
    try:
        with SessionLocal() as db:
            workspace = db.get(Workspace, args.workspace_id)
            if workspace is None or workspace.status != "ready":
                parser.exit(1, "Workspace is unavailable for preview preparation.\n")
            customer = db.get(User, workspace.user_id)
            if customer is None or customer.status != "active":
                parser.exit(1, "Workspace account is inactive.\n")
            shape = preview.detect(workspace)
            if shape["framework"] not in {"react", "vite"}:
                parser.exit(1, "Only React and Vite dependency preparation is supported.\n")
            source = io.BytesIO()
            preview_snapshot.export(workspace, source, source_subdir=shape.get("source_subdir"))
            limits = preview_npm_cache.user_dependency_limits(db, customer)
        packages = preview_npm_cache.prepare(source.getvalue(), limits=limits, allow_download=True)
    except preview_npm_cache.PlanDependencyLimit as exc:
        parser.exit(1, json.dumps(exc.detail) + "\n")
    except preview_npm_cache.PackagePreparationError as exc:
        parser.exit(1, str(exc) + "\n")
    except HTTPException as exc:
        parser.exit(1, str(exc.detail) + "\n")
    print(json.dumps({"state": "prepared", "verified_packages": len(packages)}))


if __name__ == "__main__":
    main()
