# Public page views and optional feedback

Admin → Reports → Visitor analytics is restricted to the existing owner role. Regular admins cannot read it. Financial reports remain independent.

## Rollout

Install backend/requirements.txt in the service venv, run alembic upgrade head from backend (0056_public_counts), restart the Gateway with lifespan enabled and refresh versioned assets. No backfill. Use an isolated TEST database. Check owner access, ordinary admin 403, anonymous 401 and the mobile landing before promotion. The workflows are manual. Do not use the admin promotion script to change roles.

Country is Unknown by default. Only set GATEWAY_TRUSTED_CLIENT_COUNTRY_MMDB to an absolute, readable, maintained local Country MMDB file after verifying the ASGI client IP is trustworthy. Restrict the origin to the trusted reverse proxy, overwrite forwarding headers from verified connection metadata and check Uvicorn trusts only that proxy. If behind a CDN, verify its source ranges and real IP restoration first. Leave unset if uncertain. Restart after file updates. No CDN headers are parsed by this feature. A licensed local database must be supplied separately. VPNs and proxies affect accuracy.

## Interpretation

* One anonymous initial landing render on / or /index.html after navigation resolves, excluding queries, fragments and automated browsers. The browser sends a fixed source category without cookies or referrer. Also counts successful document GETs for /ar/demo, /en/demo, /ar/project-preview, /en/project-preview and /ar/aden-cafe/ without queries. No session, account, signup or conversion inference. Refreshes repeat. Missing referrer includes direct traffic.
* X-Gateway-QA on all test requests, known bot agents and prefetch are excluded. Cached responses, JS blocking, browsers without Fetch Metadata, outages, throttling and filters can undercount. Synthetic submissions and bots can inflate results. Fixed per-worker minute limits of 600 landing signals and 30 feedback choices are shared. Limit request size and traffic at the reverse proxy. No raw input logging should be enabled.
* Aggregate rows only. The database stores Aden date, public path or fixed answer, country code, source class and count. Answers have blank country and source. No personal fields or linkage. Startup and five-minute maintenance mark collection days and delete days older than the current and preceding 29 Aden dates. Missing days are unavailable. Zero means the collector ran but recorded no views. Partial days and interruptions within a day are possible. Refresh time is report generation time.
* Roll back application and assets together, unset the MMDB path, then downgrade to 0055_homepage_item_archive only if removing the counters is intended. Downgrade permanently discards the aggregate table.

Run python -m pytest tests/test_traffic.py from backend with the usual test DATABASE_URL (PostgreSQL format). Tests override storage with disposable SQLite and exercise the migration.

## Isolated verification and staging checks

Use a fresh disposable PostgreSQL 16 cluster bound only to loopback. Name its empty database opencode_gateway_test as required by migration 0037. Never point these checks at a shared service. Set DATABASE_URL to that local database using postgresql+psycopg, WORKSPACE_ROOT and RUNTIME_ROOT to temporary directories and GATEWAY_GUEST_WORKSPACE=1. From backend run:

    python -m alembic upgrade head
    python -m alembic downgrade 0055_homepage_item_archive
    python -m alembic upgrade head
    python -m alembic current
    python -m pytest -q tests/test_traffic.py tests/test_guest_workspace.py tests/test_notifications.py

The pytest fixtures use SQLite. For PostgreSQL integration, run the following separately against the migrated app using the guest default and Pi invalidation stubs from test_guest_workspace.py. Disable lifespan background jobs and invoke traffic.maintain() once. Use temporary User and AuthSession fixtures as in that test with roles owner and admin, leaving require_user and require_admin unchanged.

1. GET /api/admin/traffic as owner (200), ordinary admin (403), anonymous (401) and via a new /api/auth/guest session (403). Expect six unavailable days and one zero before traffic.
2. Use a synthetic Country MMDB with one global /32 mapped to YE. Pass that address twice via a test ASGI scope and pass an unmapped address and loopback once each. GET /ar/demo with Sec-Fetch-Dest document and a conflicting CF-IPCountry. Expect YE 2 and Unknown 2, with only day, bucket, country, source and n in public_counts.
3. On the local HTTP fixture only, set COOKIE_SECURE=false. At 360×800 mark all browser requests X-Gateway-QA. Choose Try as guest → Aden Café → Continue → Create project. Open the sidebar → Preview → Start preview. Verify the café inside the iframe, expand feedback and skip. The preview should remain ready and the four public counts unchanged.

At the real proxy verify both IPv4 and IPv6 paths for the HTML guides and /api/public/pulse. Confirm direct origin access is blocked, only trusted proxy hops can set the effective client, and client-supplied forwarding and country headers cannot change results. Compare controlled requests from known regions on isolated staging against expected country buckets without logging addresses. Verify missing mappings produce Unknown, no request bodies are logged, dynamic reports bypass caches and the proxy forwards Origin and Sec-Fetch headers. Keep country mapping disabled until verified.

## TEST release checklist

- Confirm the designated TEST operator has an isolated database, workspace root and Pi session root, no live customer imports and a recovery snapshot. Record the candidate commit and verify that the TEST release contains it. The manual TEST workflow accepts only the updates branch. A feature branch PR does not automatically create a preview. Rehearse downgrade only on a disposable copy.
- Through the normal HTTPS entry, verify the shell revalidates (ETag → 304), all eight versioned JS/CSS assets are immutable, stale versions must revalidate and the local Arabic font returns WOFF2. Check the guest can start without dismissing feedback and that no notifications request is made for a guest.
- With a fresh isolated dataset and country disabled, load / three times, /ar/demo, /en/demo and /ar/project-preview once each in an ordinary browser. Submit one fixed answer and skip once. Expect six Unknown views with a 3/1/1/1 page split and one separate answer. Repeat under X-Gateway-QA and verify totals stay unchanged. A rejected feedback submission must not show success. Confirm private pages do not add counts.
- Check owner Reports on mobile and verify no-store, 401 anonymous, 403 guest and ordinary admin. Confirm the TEST Pi socket handoff, file listing, session, messages, queue, permissions, sustained event stream and café preview. Check worker logs for cleanup warnings. No provider request is necessary for static preview.
- Confirm local MMDB provenance, updates and proxy trust as above before enabling country. Keep TEST totals separate. Production starts with no history.

### Local rehearsal limitations

PostgreSQL 16.16, Nginx 1.26.3 and Chromium were run on loopback with temporary TLS, a disposable database and local fixture sessions. The Gateway proxy example was adapted to local ports. A direct loopback browser pass tested real fetch metadata. A second browser pass intercepted the documented TEST origin locally, supplying fetch metadata and routing through loopback TLS. Pi Central and Pi SDK 1.10.0 handled session and file requests with a fixture model catalog. The environment prohibited filesystem sockets, so the Pi handler received requests over a subprocess pipe, and only the opening event frame was checked. A completed-upload cleanup warning appeared on a fresh workspace without uploads. No AI generation, actual TEST server, CDN cache, or production geography was exercised.
