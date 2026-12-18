# LIVE Gateway release gate

The protected production workflow still accepts a manual dispatch from master only. This change has no deployment trigger. It applies to Gateway-only releases. Never run the promotion script as a dry run.

## Compatibility and stop conditions

- The LIVE Nginx snippet and shared Pi entry point must already match the candidate. The routine path compares them, checks active isolation without changing ACLs or units, and excludes the Pi entry point from synchronization. It never dumps, edits, validates globally or reloads Nginx. There is no preview host dependency. Proxy or Pi changes require separate maintenance review. The standalone isolation activation command is outside this release path.
- Before and after Gateway changes, the Unix socket must be healthy. Loopback HTTPS must validate the LIVE certificate with the system trust store and return 200 on /api/health and 401 on anonymous /native-direct/api/session. External workflow checks remain in place. A CDN-only certificate or proxy drift blocks release. Do not disable TLS validation.
- The existing service venv needs SQLAlchemy and psycopg. Matching PostgreSQL clients must be under /usr/bin or /bin. The database URL must contain the relevant connection options supported by verify-live-recovery.py. Confirm a single explicit LIVE endpoint, identical client identity and no ambient PG overrides. Allow capacity for one additional full dump and multiple sequential archive reads within the workflow timeout. Stop if storage, time or evidence is insufficient.

## Before dispatch — authorized production operator

1. Review the exact deployed-to-candidate range, migration direction and rollback compatibility. Record the old SHA, active database revision, known-good source bundle, dependency lock or venv snapshot and private configuration recovery reference. Retain these outside both synchronized trees. Verify the release does not need changes to shared services.
2. Use an existing private LIVE custom-format archive completed within 24 hours. If none qualifies, stop and use the established authorized backup process. The file must be owned by the deploy account, mode 0600, in the existing mode 0700 /home/tahir/opencode-gateway/backups directory. Verify its source, original completion time and SHA-256 against independent backup records. Never relabel or touch an old archive to refresh its age.
3. Require evidence of a successful recovery of **that exact digest** within the last hour. Evidence must cover restoration into an approved isolated recovery target, matching PostgreSQL extensions and roles, successful schema and data load, matching Alembic revision, expected critical tables, constraints and representative read checks. Retain the evidence in private operations records. If absent, halt for the authorized recovery owner. This workflow never initiates a restore.
4. Once the approved final master SHA is known, the operator atomically installs a root-owned regular file /run/opencode-gateway-live-recovery.json readable by the deploy account, e.g. root with a dedicated operator group and mode 0640. No group or other write permission. Use this metadata only, replacing all placeholders. Both epoch fields are integer UTC seconds. The archive epoch must equal its original modification time rounded down. The backup name follows pre-live-YYYYMMDDTHHMMSSZ-12lowercasehex.dump and may reference an earlier release.

```json
{
  "target_sha": "<full 40-character candidate SHA>",
  "database": "opencode_gateway",
  "revision": "<restored and current LIVE Alembic revision>",
  "archive": "<existing archive basename>",
  "sha256": "<verified lowercase digest>",
  "backup_epoch": 0,
  "verified_epoch": 0,
  "restore_verified": true
}
```

5. Use the existing protected manual workflow after approval. It stages the candidate separately. Before synchronizing the active application, it checks the evidence, compares the current schema read-only, creates a separate private dump, checks its digest, reads its catalogue and streams its contents to /dev/null. It rechecks operator approval before synchronization. Only the prior attested archive has restoration evidence. The one-hour approval and 24-hour archive windows are proposed release policy. Remove the approval after the attempt. Reconfirm evidence before any retry.
6. Confirm workflow SHA, migration head, service health and anonymous Pi rejection. Verify the intended owner-only feature through normal authentication. Share only the release SHA, UTC confirmation time and pass/fail. Keep dumps, credentials, internal paths, logs and recovery records private.

## Failure and recovery

A preflight failure leaves the running application untouched. The staged bundle or a partial archive can remain. Never attest a failed dump. After source synchronization, a failure can leave the application partially updated. Stop and retain the failure evidence. The operator must restore the known-good Gateway source, dependencies and configuration under change control and recheck health and authentication. For additive migration 0056, first confirm the previous application can safely ignore the new table. Downgrading drops aggregate data. Database recovery needs separate authorization and reconciliation of writes since the backup. No automatic downgrade, proxy replacement or shared Pi restart occurs. Existing explicit isolation maintenance retains its configuration rollback.
