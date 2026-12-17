import xml.etree.ElementTree as ET
from html.parser import HTMLParser

import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.services import admin_email_config
from app.services.workspaces import template_files

SITE = "https://opencode-gateway.codes"
GUIDES = {"ar": "/ar/project-preview", "en": "/en/project-preview"}
DEMOS = {"ar": "/ar/demo", "en": "/en/demo"}
CAFE = "/ar/aden-cafe/"
RESEND_WEBHOOK = "/api/support/resend/webhook"


class PageMetadata(HTMLParser):
    def __init__(self, html):
        super().__init__()
        self.lang = None
        self.direction = None
        self.canonical = None
        self.alternates = {}
        self.feed(html)

    def handle_starttag(self, tag, attrs):
        attributes = dict(attrs)
        if tag == "html":
            self.lang = attributes.get("lang")
            self.direction = attributes.get("dir")
        if tag == "link" and attributes.get("rel") == "canonical":
            self.canonical = attributes["href"]
        if tag == "link" and attributes.get("rel") == "alternate":
            self.alternates[attributes["hreflang"]] = attributes["href"]


@pytest.mark.parametrize(("path", "media_type"), [
    ("/", "text/html"),
    ("/robots.txt", "text/plain"),
    ("/sitemap.xml", "application/xml"),
    (GUIDES["ar"], "text/html"),
    (GUIDES["en"], "text/html"),
    ("/guides.css", "text/css"),
    (DEMOS["ar"], "text/html"),
    (DEMOS["en"], "text/html"),
    ("/demo.css", "text/css"),
    (CAFE, "text/html"),
    (CAFE + "styles.css", "text/css"),
    (CAFE + "editor", "text/html"),
    (CAFE + "editor.css", "text/css"),
    (CAFE + "editor.js", "text/javascript"),
])
def test_public_seo_response(path, media_type):
    client = TestClient(app)
    response = client.get(path)
    assert response.status_code == 200
    assert response.headers["content-type"].split(";")[0] == media_type
    assert client.get(path, headers={"If-None-Match": response.headers["etag"]}).status_code == 304
    if path != "/":
        head = client.head(path)
        assert head.status_code == 200
        assert head.headers["content-type"] == response.headers["content-type"]
        assert head.content == b""


def test_crawl_metadata_matches_the_public_routes():
    client = TestClient(app, base_url="https://gateway.example")
    assert PageMetadata(client.get("/").text).canonical == SITE + "/"
    urls = [element.text for element in ET.fromstring(client.get("/sitemap.xml").content)
            .findall("{*}url/{*}loc")]
    assert urls == [SITE + "/", *(SITE + path for path in (*GUIDES.values(), *DEMOS.values(), CAFE))]
    assert f"Sitemap: {SITE}/sitemap.xml" in client.get("/robots.txt").text.splitlines()
    for localized_routes in (GUIDES, DEMOS):
        for language, direction in (("ar", "rtl"), ("en", "ltr")):
            page = PageMetadata(client.get(localized_routes[language]).text)
            assert (page.lang, page.direction) == (language, direction)
            assert page.canonical == SITE + localized_routes[language]
            assert page.alternates == {lang: SITE + path for lang, path in localized_routes.items()}



@pytest.mark.parametrize("path", [
    "/?signup=1&lang=en",
    "/?login=1",
    "/index.html?signup=1&template=aden-cafe-demo",
])
def test_auth_entry_variants_are_crawlable_but_not_indexable(path):
    client = TestClient(app)
    response = client.get(path)
    assert response.status_code == 200
    assert response.headers["x-robots-tag"] == "noindex, follow"
    assert PageMetadata(response.text).canonical == SITE + "/"
    cached = client.get(path, headers={"If-None-Match": response.headers["etag"]})
    assert cached.status_code == 304
    assert cached.headers["x-robots-tag"] == "noindex, follow"


def test_public_pages_keep_their_indexing_policy():
    client = TestClient(app)
    for path in ("/", "/?lang=en", "/?signup=0", *GUIDES.values(), *DEMOS.values(), CAFE):
        response = client.get(path)
        assert response.status_code == 200
        assert "x-robots-tag" not in response.headers
    robots_rules = client.get("/robots.txt").text.splitlines()
    assert "Disallow: /api/" in robots_rules
    assert [rule for rule in robots_rules if rule.startswith("Allow: /api/")] == [
        f"Allow: {RESEND_WEBHOOK}$",
    ]


@pytest.mark.parametrize("method", ["GET", "HEAD"])
def test_resend_webhook_crawl_response_does_not_use_webhook_configuration(method, monkeypatch):
    def unexpected_config_read(db):
        pytest.fail("A crawl request must not access webhook configuration")

    monkeypatch.setattr(admin_email_config, "read", unexpected_config_read)
    response = TestClient(app).request(method, RESEND_WEBHOOK)
    assert response.status_code == 200
    assert response.content == b""
    assert response.headers["x-robots-tag"] == "noindex"
    assert response.headers["cache-control"] == "no-store"


def test_resend_webhook_post_still_requires_a_signature(monkeypatch):
    monkeypatch.setattr(admin_email_config, "read", lambda db: {
        "resend_webhook_secret": "whsec_dGVzdC1zaWduaW5nLWtleQ==",
    })
    response = TestClient(app).post(RESEND_WEBHOOK, json={"type": "email.received"})
    assert response.status_code == 401
    assert response.json()["detail"] == "Invalid webhook signature"


def test_seo_routes_respect_explicit_public_boundary(monkeypatch):
    gateway = "https://gateway.example"
    preview = "https://preview.example"
    monkeypatch.setenv("PREVIEW_PUBLIC_ORIGIN", preview)
    preview_client = TestClient(app, base_url=preview)
    for path in ("/robots.txt", "/sitemap.xml", "/guides.css", "/demo.css", CAFE, CAFE + "styles.css", CAFE + "editor", CAFE + "editor.css", CAFE + "editor.js", *GUIDES.values(), *DEMOS.values()):
        assert preview_client.get(path).status_code == 404
    client = TestClient(app, base_url=gateway)
    assert client.get("/public/guides/project-preview-en.html").status_code == 404
    assert client.get("/public/demo/work-tracker-en.html").status_code == 404
    assert client.get("/docs/PI_CENTRAL_MIGRATION_AR.md").status_code == 404


def test_public_cafe_matches_the_editable_template_without_its_catalogue_links():
    client = TestClient(app)
    public_page = client.get(CAFE)
    assert public_page.status_code == 200
    assert PageMetadata(public_page.text).canonical == SITE + CAFE
    assert 'href="/?signup=1&amp;lang=ar&amp;template=aden-cafe-demo"' in public_page.text
    assert 'href="/ar/aden-cafe/editor"' in public_page.text
    editor = client.get(CAFE + "editor")
    assert editor.status_code == 200
    assert 'title="معاينة تعديلات مقهى عدن" sandbox referrerpolicy="no-referrer"' in editor.text
    files = template_files("aden-cafe-demo")
    assert "مقهى عدن" in files["index.html"]
    assert "قهوة يمنية بالهيل" in files["index.html"]
    assert "public-demo" not in files["index.html"]
    assert "signup=1" not in files["index.html"]
    assert PageMetadata(files["index.html"]).canonical is None
    assert client.get(CAFE + "styles.css").text == files["styles.css"]
    assert client.get("/public/demo/aden-cafe/index.html").status_code == 404
    response = client.post("/api/projects", json={
        "source_type": "template",
        "template": "aden-cafe-demo",
        "project_name": "مقهى عدن",
    })
    assert response.status_code == 401
