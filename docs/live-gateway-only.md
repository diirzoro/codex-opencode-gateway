# LIVE Gateway deployment

The protected production workflow still accepts a manual dispatch from master only. This change has no deployment trigger. It applies to Gateway-only releases. Never run the promotion script as a dry run.

## Compatibility and stop conditions

- The LIVE Nginx snippet and shared Pi entry point must already match the candidate. The routine path compares them, checks active isolation without changing ACLs or units, and excludes the Pi entry point from synchronization. It never dumps, edits, validates globally or reloads Nginx. There is no preview host dependency. Proxy or Pi changes require separate maintenance review. The standalone isolation activation command is outside this release path.
- Before and after Gateway changes, the Unix socket must be healthy. Loopback HTTPS must validate the LIVE certificate with the system trust store and return 200 on /api/health and 401 on anonymous /native-direct/api/session. External workflow checks remain in place. A CDN-only certificate or proxy drift blocks release. Do not disable TLS validation.
- The existing service venv and LIVE database must be available for Alembic. The deployment does not request or create a database archive. Backup and restore operations are managed independently.

## Release procedure

1. Confirm the exact master revision and review any pending migration for compatibility with the previous Gateway version.
2. Run the existing protected manual workflow from master. It stages the candidate, checks the LIVE boundary, synchronizes Gateway, applies migrations, and checks the service again.
3. Confirm the workflow SHA, migration head, service health and anonymous Pi rejection. Verify owner-only features through normal authentication. Share only the release SHA, confirmation time and result. Keep credentials and recovery records private.

## Failure and recovery

A preflight failure leaves the running application untouched. The staged bundle can remain. Never attest a failed dump. After source synchronization, a failure can leave the application partially updated. Stop and retain the failure evidence. The operator must restore the known-good Gateway source, dependencies and configuration under change control and recheck health and authentication. For additive migration 0056, first confirm the previous application can safely ignore the new table. Downgrading drops aggregate data. Database recovery needs separate authorization and reconciliation of writes since the backup. No automatic downgrade, proxy replacement or shared Pi restart occurs. Existing explicit isolation maintenance retains its configuration rollback.
