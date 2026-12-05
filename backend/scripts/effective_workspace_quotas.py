"""Print the effective workspace quota for the host quota provisioner."""
import argparse

from sqlalchemy import select

from app.database import SessionLocal
from app.models import User
from app.services.storage_policy import quota_mb


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--username", help="Print only this account, for diagnosis")
    args = parser.parse_args()
    with SessionLocal() as db:
        query = select(User.id).order_by(User.id)
        if args.username:
            query = query.where(User.username == args.username)
        ids = list(db.scalars(query))
        if args.username and not ids:
            parser.error("Gateway account not found")
        rows = [(user_id, quota_mb(db, user_id)) for user_id in ids]
    for user_id, capacity in rows:
        print(f"{user_id}|{capacity}")


if __name__ == "__main__":
    main()
