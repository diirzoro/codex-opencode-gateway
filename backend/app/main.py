from pathlib import Path
from functools import lru_cache
import hashlib
import re
import asyncio
import time
from contextlib import asynccontextmanager, suppress
from fastapi import FastAPI, Request, HTTPException
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse, Response
from urllib.parse import urlsplit
from .routes import traffic, admin, auth, locations, profile
from .routes import workspaces, github, dashboard, plans, billing, management, homepage
from .services import workspace_cache, customer_lifecycle, preview_access
from .routes import preview_public, native_sessions, payment_gateways
from .config import settings

async def retention_maintenance():
    # Retention bookkeeping must not delay the HTML shell or authentication.
    for initialize in (traffic.maintain, workspace_cache.initialize, customer_lifecycle.initialize):
        try:
            await asyncio.to_thread(initialize)
        except Exception:
            import logging
            logging.getLogger(__name__).warning("Retention policy initialization could not complete")
    # Reuse this EXISTING maintenance task for the current Gateway's
    # isolated Pi provider/model snapshot. Pi is contacted only for an empty catalog or once it is 14 days
    # old. This runs off-thread and never in a chat, prompt, or page request.
    async def refresh_pi_catalog():
        try:
            directory_ready = await asyncio.to_thread(management._ai_refresh_provider_directory)
            pi_ready = await asyncio.to_thread(management._ai_catalog_refresh_if_due)
            return directory_ready and pi_ready
        except Exception:
            import logging
            logging.getLogger(__name__).warning("Pi AI catalog maintenance unavailable")
            return False
    catalog_ready = await refresh_pi_catalog()
    next_catalog_check = time.monotonic() + (3600 if catalog_ready else 900)
    while True:
        await asyncio.sleep(300)
        if time.monotonic() >= next_catalog_check:
            catalog_ready = await refresh_pi_catalog()
            next_catalog_check = time.monotonic() + (3600 if catalog_ready else 900)
        from .services import email_notifications, github as github_service, registration_drafts
        for job in (traffic.maintain, customer_lifecycle.archive_due, email_notifications.sweep,
                    github_service.expire_pending_authorizations, registration_drafts.sweep):
            try:
                await asyncio.to_thread(job)
            except Exception:
                # Jobs log sanitized IDs/categories; never print operational data.
                import logging
                logging.getLogger(__name__).warning("Retention maintenance pass could not complete")

async def guest_maintenance():
    from .services import guest_workspace
    while True:
        await asyncio.sleep(5 if guest_workspace.enabled() else 60)
        try:
            await asyncio.to_thread(guest_workspace.sweep)
        except Exception:
            import logging
            logging.getLogger(__name__).warning("Guest cleanup could not run")


@asynccontextmanager
async def lifespan(app):
    cleanup = asyncio.create_task(retention_maintenance())
    guests = asyncio.create_task(guest_maintenance())
    try:
        yield
    finally:
        cleanup.cancel()
        guests.cancel()
        for task in (cleanup, guests):
            with suppress(asyncio.CancelledError):
                await task

preview_access.install_access_log_redaction()

app = FastAPI(title="Pi Gateway API", version="0.1.0", lifespan=lifespan)
app.include_router(auth.router); app.include_router(profile.router); app.include_router(locations.router); app.include_router(admin.router)
app.include_router(native_sessions.router)
app.include_router(workspaces.router)
app.include_router(workspaces.agent_preview_router)
app.include_router(workspaces.preview_snapshot_router)
app.include_router(preview_public.router)
# Pi Central owns AI execution, messages, tools, approvals and SSE.
# Gateway only controls account-owned credentials and metadata.
app.include_router(github.router)
app.include_router(dashboard.router)
app.include_router(plans.router)
app.include_router(billing.router)
app.include_router(payment_gateways.router)
app.include_router(management.router)
app.include_router(homepage.router)
app.include_router(traffic.router)

@app.get("/api/health")
def health(): return {"status": "ok"}
frontend = Path(__file__).resolve().parents[2]

# Server-to-server callbacks that are authenticated by signature, not cookies.
_CROSS_SITE_EXEMPT = {"/api/github/webhook", "/api/billing/stripe/webhook"}

@app.middleware("http")
async def browser_boundary(request: Request, call_next):
    # The Gateway is an internal admin service on its own port; the single user
    # entry is Nginx. Reject direct requests addressed to the Gateway port so
    # the app is not served as a second standalone frontend. Nginx forwards the
    # browser Host (8080) so the internal proxy is unaffected.
    host = request.headers.get("host", "")
    try:
        direct_port = urlsplit("http://" + host).port
    except ValueError:
        direct_port = None
    if direct_port == settings.app_port:
        return JSONResponse({"detail": "Not found"}, status_code=404,
                            headers={"Cache-Control": "no-store"})
    # Gateway-owned provider/model/account operations reuse the existing
    # authenticated API URLs. No OpenCode engine or Python AI executor is used.
    preview_host = preview_access.is_preview_host(request)
    preview_api = preview_host and re.fullmatch(r'/preview/[A-Za-z0-9_=-]+/api(?:/[^?#]*)?', request.url.path) is not None
    preview_mutation = preview_api and request.method in {'POST','PUT','PATCH','DELETE','OPTIONS'}
    if preview_host and (
        (request.method not in {'GET','HEAD'} and not preview_mutation) or not request.url.path.startswith('/preview/')):
        return JSONResponse({'detail':'Not found'},status_code=404,
                            headers={'Cache-Control':'no-store','X-Frame-Options':'DENY'})
    origin = request.headers.get("origin")
    if not preview_mutation and request.method not in {"GET", "HEAD", "OPTIONS"} and request.url.path not in _CROSS_SITE_EXEMPT:
        if request.headers.get("sec-fetch-site") == "cross-site":
            return JSONResponse({"detail": "Cross-site request denied"}, status_code=403)
        if origin and (urlsplit(origin).scheme, urlsplit(origin).netloc) != (request.url.scheme, request.url.netloc):
            return JSONResponse({"detail": "Cross-site request denied"}, status_code=403)
    response = await call_next(request)
    if response.status_code == 200 and request.url.path in traffic.PAGES:
        await asyncio.to_thread(traffic.public_document, request, request.url.path)
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["Referrer-Policy"] = "same-origin"
    # Correlate failed Preview documents/assets without recording URLs, query
    # parameters, cookies, source, user IDs or arbitrary incoming header values.
    if (request.method == "GET" and response.status_code >= 400
        and re.fullmatch(r"/api/workspaces/[0-9a-f-]{36}/preview/live/.*", request.url.path)):
        import logging
        import uuid
        reference = uuid.uuid4().hex[:12]
        site = request.headers.get("sec-fetch-site", "missing")
        dest = request.headers.get("sec-fetch-dest", "missing")
        site = site if site in {"same-origin", "same-site", "cross-site", "none", "missing"} else "other"
        dest = dest if dest in {"iframe", "document", "script", "style", "image", "empty", "missing"} else "other"
        logging.getLogger(__name__).warning(
            "Preview relay failed status=%d site=%s destination=%s reference=%s",
            response.status_code, site, dest, reference)
        response.headers["X-Preview-Reference"] = reference
    owned_preview = (getattr(request.state, "owned_preview_response", False) is True
        and request.method == "GET"
        and re.fullmatch(r"/api/workspaces/[0-9a-f-]{36}/preview/live/.*", request.url.path)
        and response.headers.get("Content-Security-Policy") == "sandbox allow-scripts")
    public_preview = (preview_access.is_preview_host(request)
        and getattr(request.state,'public_preview_response',False) is True
        and (request.method in {'GET','HEAD'} or preview_mutation)
        and request.url.path.startswith('/preview/'))
    if public_preview:
        if 'X-Frame-Options' in response.headers:
            del response.headers['X-Frame-Options']
        if 'Set-Cookie' in response.headers:
            del response.headers['Set-Cookie']
        response.headers['Referrer-Policy'] = 'no-referrer'
        response.headers['Cache-Control'] = 'no-store'
    elif owned_preview:
        # Opaque-origin sandbox is retained. Only our own application can frame
        # an owned preview; authentication/errors and every other page deny it.
        if "X-Frame-Options" in response.headers:
            del response.headers["X-Frame-Options"]
        response.headers["Content-Security-Policy"] = "sandbox allow-scripts allow-forms; form-action 'none'; frame-ancestors 'self'"
        response.headers["Referrer-Policy"] = "no-referrer"
    else:
        response.headers["X-Frame-Options"] = "DENY"
    if request.url.path.startswith("/api/"):
        response.headers["Cache-Control"] = "no-store"
    elif request.url.path in {"/", "/index.html"}:
        response.headers["Cache-Control"] = "no-cache"
        if any(request.query_params.get(flag) == "1" for flag in ("signup", "login")):
            response.headers["X-Robots-Tag"] = "noindex, follow"
    elif request.url.path.lstrip("/") in _VERSIONED_ASSETS:
        name = request.url.path.lstrip("/")
        response.headers["Cache-Control"] = ("public, max-age=31536000, immutable"
            if request.query_params.get("v") == asset_version(name) else "public, max-age=0, must-revalidate")
    return response

# Explicit public assets only. Never mount the repository, docs or runtime root.
_VERSIONED_ASSETS = {"app.js", "enhancements.js", "management.js", "dashboards.js", "runtime-client.js", "native-session-client.js", "notifications.js", "styles.css"}

@lru_cache(maxsize=32)
def _asset_digest(name, modified, size):
    return hashlib.sha256((frontend / name).read_bytes()).hexdigest()[:16]

def asset_version(name):
    stat = (frontend / name).stat()
    return _asset_digest(name, stat.st_mtime_ns, stat.st_size)

def public_file(name, media_type=None):
    def serve(request: Request):
        if name == "index.html":
            html = (frontend / name).read_text(encoding="utf-8")
            # index.html already loads native-session-client.js once.
            # Do not inject a second copy when Pi TEST is enabled.
            # Content versions change automatically when any script/style changes.
            html = re.sub(r'(src|href)="([\w.-]+)\?v=[^"]*"',
                          lambda match: f'{match[1]}="{match[2]}?v={asset_version(match[2])}"'
                          if match[2] in _VERSIONED_ASSETS else match[0], html)
            etag = '"' + hashlib.sha256(html.encode()).hexdigest() + '"'
            response = HTMLResponse(html, headers={"ETag": etag})
        else:
            path = frontend / name
            response = FileResponse(path, stat_result=path.stat(), media_type=media_type)
            etag = response.headers["etag"]
        if any(tag.strip().removeprefix("W/") in {etag, "*"}
               for tag in request.headers.get("if-none-match", "").split(",")):
            return Response(status_code=304, headers={"ETag": etag})
        return response
    return serve

for url, name in {"/": "index.html", "/index.html": "index.html", "/app.js": "app.js", "/enhancements.js": "enhancements.js", "/management.js": "management.js", "/dashboards.js": "dashboards.js", "/runtime-client.js": "runtime-client.js", "/native-session-client.js": "native-session-client.js", "/notifications.js": "notifications.js", "/styles.css": "styles.css"}.items():
    app.add_api_route(url, public_file(name), methods=["GET"], include_in_schema=False)

# Public discovery files and localized guides, independent of project preview routes.
for url, (name, media_type) in {
    "/assets/branding/opencode-gateway-logo.png": ("assets/branding/opencode-gateway-logo.png", "image/png"),
    "/assets/fonts/noto-sans-arabic-regular.woff2": ("assets/fonts/noto-sans-arabic-regular.woff2", "font/woff2"),
    "/robots.txt": ("public/robots.txt", "text/plain"),
    "/sitemap.xml": ("public/sitemap.xml", "application/xml"),
    "/ar/project-preview": ("public/guides/project-preview-ar.html", "text/html"),
    "/en/project-preview": ("public/guides/project-preview-en.html", "text/html"),
    "/ar/demo": ("public/demo/work-tracker-ar.html", "text/html"),
    "/en/demo": ("public/demo/work-tracker-en.html", "text/html"),
    "/ar/aden-cafe/": ("public/demo/aden-cafe/index.html", "text/html"),
    "/ar/aden-cafe/editor": ("public/demo/aden-cafe/editor.html", "text/html"),
    "/ar/aden-cafe/editor.css": ("public/demo/aden-cafe/editor.css", "text/css"),
    "/ar/aden-cafe/editor.js": ("public/demo/aden-cafe/editor.js", "text/javascript"),
    "/ar/aden-cafe/styles.css": ("public/demo/aden-cafe/styles.css", "text/css"),
    "/demo.css": ("public/demo/demo.css", "text/css"),
    "/guides.css": ("public/guides/guides.css", "text/css"),
}.items():
    app.add_api_route(url, public_file(name, media_type), methods=["GET", "HEAD"], include_in_schema=False)

# Explicit, fixed public brand files; never expose the source directory.
for brand in ("anthropic", "cloudflare", "deepseek", "google", "groq", "mistral", "nvidia", "openai", "openrouter", "xai", "qwen", "opencode"):
    name = f"assets/providers/{brand}.svg"
    app.add_api_route("/" + name, public_file(name), methods=["GET"], include_in_schema=False)
