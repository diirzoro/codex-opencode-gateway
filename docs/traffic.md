# Public page views and optional feedback

Admin → Overview shows cumulative public page views and approximate regions for today, the current calendar month and the current calendar year, using Aden time. A page reload or the Refresh button fetches a fresh snapshot. The dashboard shows aggregate counts by region without visitor names, email addresses, or IP addresses. Financial reports remain independent.

## Rollout

Install backend/requirements.txt in the service venv, run alembic upgrade head from backend (0056_public_counts), restart the Gateway with lifespan enabled and refresh versioned assets. No backfill. The release target is master → LIVE only. Verify the running revision and the LIVE-only deployment path. Do not use the admin promotion script to change roles.

Country is Unknown by default. Only set GATEWAY_TRUSTED_CLIENT_COUNTRY_MMDB to an absolute, readable, maintained local Country MMDB file after verifying the ASGI client IP is trustworthy. Restrict the origin to the trusted reverse proxy, overwrite forwarding headers from verified connection metadata and check Uvicorn trusts only that proxy. If behind a CDN, verify its source ranges and real IP restoration first. Leave unset if uncertain. Restart after file updates. No CDN headers are parsed by this feature. A licensed local database must be supplied separately. VPNs and proxies affect accuracy.

Regions use the [UN M49 geographic groups](https://unstats.un.org/unsd/methodology/m49/overview/), with a separate Middle East group including Egypt, Iran and Türkiye. Each view contributes to exactly one group. Visits with no known country remain in Unknown.

## Interpretation

* One anonymous initial landing render on / or /index.html after navigation resolves, excluding unrecognized query keys, fragments and automated browsers. The browser sends a fixed source category without cookies or referrer. Also counts successful document GETs for /ar/demo, /en/demo, /ar/project-preview, /en/project-preview and /ar/aden-cafe/ with the same query allowlist. Standard UTM tags, common click IDs and ref/source/lang keys are accepted. Values never enter analytics. Mixing in login, callback or QA keys excludes the request. No session, account, signup or conversion inference. Refreshes repeat. Missing referrer includes direct traffic.
* X-Gateway-QA on all test requests, known bot agents and prefetch are excluded. Cached responses, JS blocking, browsers without Fetch Metadata, outages, throttling and filters can undercount. Synthetic submissions and bots can inflate results. Fixed per-worker minute limits of 600 landing signals and 30 feedback choices are shared. Limit request size and traffic at the reverse proxy. No raw input logging should be enabled.
* Aggregate rows only. The database stores Aden date, public path or fixed answer, country code, source class and count. Answers have blank country and source. No personal fields or linkage. Startup and five-minute maintenance mark collection days and retain the current Aden calendar year and at least the last 30 days. Previously removed figures cannot be recovered. Partial periods show the number of days with data. Missing days are unavailable. Zero means the collector ran but recorded no views. Partial days and interruptions within a day are possible. Refresh time is report generation time.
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

1. GET /api/admin/traffic as owner (200), ordinary admin (200), anonymous (401) and via a new /api/auth/guest session (403). Expect six unavailable days and one zero before traffic.
2. Use a synthetic Country MMDB with one global /32 mapped to YE. Pass that address twice via a test ASGI scope and pass an unmapped address and loopback once each. GET /ar/demo with Sec-Fetch-Dest document and a conflicting CF-IPCountry. Expect YE 2 and Unknown 2, with only day, bucket, country, source and n in public_counts.
3. On the local HTTP fixture only, set COOKIE_SECURE=false. At 360×800 mark all browser requests X-Gateway-QA. Choose Try as guest → Aden Café → Continue → Create project. Open the sidebar → Preview → Start preview. Verify the café inside the iframe, expand feedback and skip. The preview should remain ready and the four public counts unchanged.

At the real proxy verify both IPv4 and IPv6 paths for the HTML guides and /api/public/pulse. Confirm direct origin access is blocked, only trusted proxy hops can set the effective client, and client-supplied forwarding and country headers cannot change results. Compare controlled requests from known regions on isolated staging against expected country buckets without logging addresses. Verify missing mappings produce Unknown, no request bodies are logged, dynamic reports bypass caches and the proxy forwards Origin and Sec-Fetch headers. Keep country mapping disabled until verified.

## LIVE release gates

- Confirm the deployed revision and review its full diff against the proposed release. Record the current Alembic head and confirm application rollback procedures.
- Use the protected master production workflow only once it is verified to operate exclusively on LIVE infrastructure. Use the existing Gateway-only deployment procedure.
- Verify release revision, database head 0056, health, Pi authentication boundary, shell revalidation and versioned assets. Check all three cumulative rows in Overview with a legitimate administrator or owner session. Anonymous report reads must return 401 and guests 403. Use X-Gateway-QA for excluded diagnostics. Account separately for any deliberate counted observation.
- Keep country mapping unset until proxy trust and the local database are verified. No synthetic aggregate rows should be imported.
