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
