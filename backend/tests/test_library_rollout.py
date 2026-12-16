"""Focused regression tests for the library administration rollout."""
import io
import json
import tarfile
import pytest
from fastapi import HTTPException
from app.services import preview_shared_library as library
from app.services import preview_build_preflight as preflight
from app.services import preview_static_artifact as static


def archive_bytes(files, mode="w"):
    output = io.BytesIO()
    with tarfile.open(fileobj=output, mode=mode) as archive:
        for name, data in files.items():
            member = tarfile.TarInfo(name)
            member.size = len(data)
            archive.addfile(member, io.BytesIO(data))
    return output.getvalue()


def test_inventory_reports_package_metadata(tmp_path):
    raw = archive_bytes({"package/package.json": json.dumps(
        {"name": "example", "version": "1.2.3"}).encode()}, "w:gz")
    (tmp_path / ("a" * 64)).write_bytes(raw)
    (tmp_path / ("b" * 64)).write_bytes(b"invalid archive")
    result = library._inventory_cached(tmp_path, 0, 0)
    assert result["archive_count"] == 2
    assert result["unidentified"] == 1
    assert result["packages"] == [{"name": "example", "version": "1.2.3", "bytes": len(raw), "archive_id": "a" * 64}]


def test_github_build_does_not_require_local_packages():
    preflight.validate_source(archive_bytes({
        "package.json": b'{"dependencies":{"example":"1.0.0"}}',
        "package-lock.json": b'{"lockfileVersion":3,"packages":{"":{"dependencies":{"example":"1.0.0"}},"node_modules/example":{"version":"1.0.0"}}}',
    }))


@pytest.mark.parametrize("files", [
    {},
    {"package.json": b"[]"},
    {"package.json": b'{"packageManager":42}'},
    {"package.json": b'{"peerDependencies":{"example":42}}'},
    {"package.json": b'{"dependencies":{"example":42}}'},
    {"package.json": b"{}", "package-lock.json": b"{}"},
    {"package.json": b"{}", "package-lock.json": b'{"lockfileVersion":3}'},
    {"package.json": b'{"dependencies":{"example":"1.0.0"}}',
     "package-lock.json": b'{"lockfileVersion":3,"packages":{"":{"dependencies":{"example":"2.0.0"}}}}'},
    {"package.json": b'{"dependencies":{},"dependencies":{}}'},
    {"package.json": b'{"peerDependencies":{"example":""}}'},
    {"package.json": b"{}", "package-lock.json": b'{"lockfileVersion":3}', "yarn.lock": b""},
])
def test_invalid_dependency_manifest(files):
    with pytest.raises(HTTPException) as error:
        preflight.validate_source(archive_bytes(files))
    assert error.value.status_code == 422


def test_avif_relay_reference_is_idempotent():
    prefix = "/preview/ticket/"
    original = b'const logo="/assets/logo.avif";'
    once = static.rewrite_references(original, "application/javascript", prefix)
    assert once == b'const logo="/preview/ticket/assets/logo.avif";'
    assert static.rewrite_references(once, "application/javascript", prefix) == once


def test_inventory_ignores_symlink_archive(tmp_path):
    target = tmp_path / "outside"
    target.write_bytes(b"not an archive")
    (tmp_path / ("a" * 64)).symlink_to(target)
    result = library._inventory_cached(tmp_path, 0, 0)
    assert result["archive_count"] == 0
    assert result["packages"] == []


def test_font_inventory_reads_the_installed_version_without_following_symlinks(tmp_path, monkeypatch):
    from app.services import preview_fonts
    monkeypatch.setattr(preview_fonts, "FONT_ROOT", tmp_path / "fonts")
    family = preview_fonts.FONT_ROOT / "cairo"
    files = family / "files"
    files.mkdir(parents=True)
    (files / "cairo-arabic.woff2").write_bytes(b"wOF2")
    (family / "index.css").write_text("/* fixture */")
    metadata = family / "version.json"
    metadata.write_text('{"package":"@fontsource/cairo","version":"5.2.8"}')
    assert preview_fonts.inventory() == [{"name": "Cairo", "version": "5.2.8", "files": 1, "bytes": 4}]

    metadata.rename(tmp_path / "outside.json")
    metadata.symlink_to(tmp_path / "outside.json")
    assert preview_fonts.inventory()[0]["version"] is None


def test_static_preview_supports_encoded_spaces_without_rebasing_external_assets(tmp_path):
    (tmp_path / "image file.avif").write_bytes(b"fixture")
    assert static.fetch(str(tmp_path), "/image%20file.avif")["type"] == "image/avif"
    original = b'a{background:url(/image%20file.avif)}b{background:url(//external.example/image.avif)}'
    assert static.rewrite_references(original, "text/css", "/preview/ticket/") == (
        b'a{background:url(/preview/ticket/image%20file.avif)}b{background:url(//external.example/image.avif)}')
