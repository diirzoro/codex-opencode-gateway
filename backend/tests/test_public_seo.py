import xml.etree.ElementTree as ET
from html.parser import HTMLParser

import pytest
from fastapi.testclient import TestClient

from app.main import app

SITE = "https://opencode-gateway.codes"
GUIDES = {"ar": "/ar/project-preview", "en": "/en/project-preview"}
DEMOS = {"ar": "/ar/demo", "en": "/en/demo"}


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
    assert urls == [SITE + "/", *(SITE + path for path in (*GUIDES.values(), *DEMOS.values()))]
    assert f"Sitemap: {SITE}/sitemap.xml" in client.get("/robots.txt").text.splitlines()
    for localized_routes in (GUIDES, DEMOS):
        for language, direction in (("ar", "rtl"), ("en", "ltr")):
            page = PageMetadata(client.get(localized_routes[language]).text)
            assert (page.lang, page.direction) == (language, direction)
            assert page.canonical == SITE + localized_routes[language]
            assert page.alternates == {lang: SITE + path for lang, path in localized_routes.items()}


def test_seo_routes_respect_explicit_public_boundary(monkeypatch):
    gateway = "https://gateway.example"
    preview = "https://preview.example"
    monkeypatch.setenv("PREVIEW_PUBLIC_ORIGIN", preview)
    preview_client = TestClient(app, base_url=preview)
    for path in ("/robots.txt", "/sitemap.xml", "/guides.css", "/demo.css", *GUIDES.values(), *DEMOS.values()):
        assert preview_client.get(path).status_code == 404
    client = TestClient(app, base_url=gateway)
    assert client.get("/public/guides/project-preview-en.html").status_code == 404
    assert client.get("/public/demo/work-tracker-en.html").status_code == 404
    assert client.get("/docs/PI_CENTRAL_MIGRATION_AR.md").status_code == 404
