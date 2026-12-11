from sqlalchemy import create_engine, select
from sqlalchemy.orm import Session

from app.database import Base
from app.models import AccountAudit, HomepageItem, User
from app.routes import management


def test_read_receipts_are_account_scoped_and_only_acknowledge_submitted_keys(tmp_path):
    engine = create_engine(f"sqlite:///{tmp_path / 'notifications.db'}")
    Base.metadata.create_all(engine)
    with Session(engine) as db:
        def account(name, role="customer"):
            return User(username=name, email=f"{name}@example.com", phone="", postal_code="",
                        password_hash="fixture", role=role, trial_started_at=management.now(),
                        trial_ends_at=management.now())

        first, second, admin = account("first"), account("second"), account("admin", "admin")
        db.add_all([first, second, admin])
        db.flush()
        first_event = AccountAudit(subject_id=first.id, action="support.feedback_reply")
        second_event = AccountAudit(subject_id=second.id, action="support.feedback_reply")
        admin_event = AccountAudit(subject_id=first.id, action="support.feedback_attempt")
        announcement = HomepageItem(item_type="announcement", title_en="Announcement",
                                    title_ar="إعلان", enabled=True)
        db.add_all([first_event, second_event, admin_event, announcement])
        db.commit()

        displayed = management.in_app_notifications(first, db, after=None)
        assert [item["id"] for item in displayed["items"]] == [first_event.id]
        announced = displayed["alerts"][0]["key"]
        assert displayed["unread"] == 2

        later = AccountAudit(subject_id=first.id, action="support.feedback_reply")
        db.add(later)
        db.commit()

        own_key = displayed["items"][0]["key"]
        keys = [own_key, announced, f"audit:{second_event.id}", f"audit:{admin_event.id}"]
        for _ in range(2):
            assert management.mark_notifications_read(
                management.NotificationRead(keys=keys), first, db
            ) == {"read": sorted([own_key, announced])}

        assert len(db.scalars(select(AccountAudit).where(
            AccountAudit.action.startswith("notification.a:"))).all()) == 2
        with Session(engine) as another_device:
            refreshed = management.in_app_notifications(another_device.get(User, first.id),
                                                        another_device, after=None)
            assert refreshed["unread"] == 1
            assert [item["id"] for item in refreshed["items"] if item["unread"]] == [later.id]
            assert not refreshed["alerts"][0]["unread"]
        assert management.in_app_notifications(second, db, after=None)["unread"] == 2
        assert management.in_app_notifications(admin, db, after=None)["unread"] == 5


def test_missing_alert_source_does_not_hide_other_notifications(tmp_path):
    engine = create_engine(f"sqlite:///{tmp_path / 'partial-alerts.db'}")
    tables = [table for table in Base.metadata.sorted_tables if table.name != "github_connections"]
    Base.metadata.create_all(engine, tables=tables)
    with Session(engine) as db:
        db.add(HomepageItem(item_type="announcement", title_en="Announcement",
                            title_ar="إعلان", enabled=True))
        db.commit()
        assert [alert["category"] for alert in management._notification_alerts(
            db, User(role="admin"), management.now())] == ["platform"]
