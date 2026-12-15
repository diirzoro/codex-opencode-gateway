"""Read-only HTML preview; never starts a shell or executes a project on the host."""
import base64
import html
import mimetypes
import posixpath
from html.parser import HTMLParser
from pathlib import PurePosixPath
from fastapi import HTTPException
from . import workspaces


class StaticPreview(HTMLParser):
    def __init__(self, workspace, filename):
        super().__init__(convert_charrefs=False)
        self.workspace=workspace
        self.parent=str(PurePosixPath(filename).parent)
        self.parts=[]
        self.skip_script=False
        self.bytes=0

    def local(self, value):
        if not value or ':' in value or value.startswith('//') or value.startswith('#'):
            return None
        name=posixpath.normpath(value.lstrip('/') if value.startswith('/') else posixpath.join(self.parent,value.split('?',1)[0]))
        try:data=workspaces.file_bytes(self.workspace,name)
        except HTTPException as error:
            if error.status_code in {403,404,413}:return None
            raise
        self.bytes+=len(data)
        if self.bytes>5000000:raise HTTPException(413,'Preview assets exceed 5 MB')
        return name,data

    def handle_starttag(self,tag,attrs):
        values=dict(attrs)
        if tag=='base':return
        if tag=='link' and values.get('rel')=='stylesheet':
            path=self.local(values.get('href'))
            if path:
                self.parts.append('<style>'+path[1].decode('utf-8').replace('</style','<\\/style')+'</style>');return
        if tag=='script' and values.get('src'):
            path=self.local(values['src'])
            if path:
                self.parts.append('<script>'+path[1].decode('utf-8').replace('</script','<\\/script')+'</script>')
            self.skip_script=True;return
        if tag=='img' and values.get('src'):
            path=self.local(values['src'])
            if path:
                values['src']='data:'+(mimetypes.guess_type(path[0])[0] or 'application/octet-stream')+';base64,'+base64.b64encode(path[1]).decode()
        self.parts.append('<'+tag+''.join(' '+name+('="'+html.escape(value,quote=True)+'"' if value is not None else '') for name,value in values.items())+'>')

    def handle_endtag(self,tag):
        if tag=='script' and self.skip_script:self.skip_script=False;return
        self.parts.append('</'+tag+'>')

    def handle_data(self,data):
        if not self.skip_script:self.parts.append(data)
    def handle_entityref(self,name):self.parts.append('&'+name+';')
    def handle_charref(self,name):self.parts.append('&#'+name+';')
    def handle_comment(self,data):self.parts.append('<!--'+data+'-->')
    def handle_decl(self,decl):self.parts.append('<!'+decl+'>')


def render(workspace,path='index.html'):
    if not path.lower().endswith(('.html','.htm')):
        raise HTTPException(422,'Static preview requires an HTML entry file')
    parser=StaticPreview(workspace,path)
    parser.feed(workspaces.content(workspace,path))
    from .preview_fonts import inline_google_fonts
    policy="default-src 'none'; img-src data: blob:; style-src 'unsafe-inline' data:; font-src data:; script-src 'unsafe-inline'; connect-src 'none'; form-action 'none'; base-uri 'none'"
    rendered = inline_google_fonts(''.join(parser.parts))
    return {"mode":"static","path":path,"html":'<meta http-equiv="Content-Security-Policy" content="'+policy+'">'+rendered,
            "browser_automation":False,"limitations":"Read-only sandboxed HTML preview. Backend servers and browser automation are not configured."}


# Project preview detection is intentionally read-only. Starting arbitrary
# uploaded code on the gateway host is forbidden; a containerized runner is
# required before any dynamically served preview can be enabled.
def detect(workspace):
    """Describe the actual project, not assume index.html exists.

    Detection reads only small, user-owned manifest files through safe_path.
    It never runs package install scripts, build hooks, shell commands or apps.
    """
    import json
    candidates = (
        ("package.json", "node"), ("pyproject.toml", "python"),
        ("requirements.txt", "python"), ("manage.py", "django"),
        ("artisan", "laravel"), ("composer.json", "php"),
        ("Cargo.toml", "rust"), ("go.mod", "go"), ("pubspec.yaml", "flutter"),
        ("pom.xml", "java"), ("build.gradle", "java"), ("build.gradle.kts", "java"),
        ("Main.java", "java"), ("server.js", "node"), ("index.html", "html"),
        ("app.py", "python"), ("main.py", "python"), ("index.php", "php"),
        ("frontend/package.json", "node"),
    )
    found = []
    manifests = {}
    for filename, kind in candidates:
        try:manifest_bytes=workspaces.file_bytes(workspace,filename,250000)
        except HTTPException as error:
            if error.status_code in {403,404,413}:continue
            raise
        found.append(filename)
        if filename in {"package.json", "frontend/package.json"}:
            try:
                data = json.loads(manifest_bytes.decode("utf-8-sig"))
                if isinstance(data, dict):
                    base_deps = data.get("dependencies")
                    dev_deps = data.get("devDependencies")
                    dependencies = {**(base_deps if isinstance(base_deps,dict) else {}),
                                    **(dev_deps if isinstance(dev_deps,dict) else {})}
                    scripts = data.get("scripts") or {}
                    manifests[filename] = {"dependencies":list(dependencies)[:120],
                                "scripts":list(scripts)[:40] if isinstance(scripts,dict) else []}
            except (ValueError,UnicodeError,TypeError):
                pass
    files = set(found)
    deps = set(manifests.get("package.json", {}).get("dependencies", []))
    frontend_deps = set(manifests.get("frontend/package.json", {}).get("dependencies", []))
    source_subdir = None
    if "package.json" in files:
        if "next" in deps: kind = "nextjs"
        elif "vite" in deps: kind = "vite"
        elif "@angular/core" in deps: kind = "angular"
        elif "nuxt" in deps: kind = "nuxt"
        elif "svelte" in deps or "@sveltejs/kit" in deps: kind = "svelte"
        elif "react" in deps: kind = "react"
        elif "vue" in deps: kind = "vue"
        else: kind = "node"
    elif "manage.py" in files: kind = "django"
    elif "artisan" in files: kind = "laravel"
    elif "pyproject.toml" in files or "requirements.txt" in files: kind = "python"
    elif "composer.json" in files: kind = "php"
    elif "Cargo.toml" in files: kind = "rust"
    elif "go.mod" in files: kind = "go"
    elif "pubspec.yaml" in files: kind = "flutter"
    elif files.intersection({"pom.xml", "build.gradle", "build.gradle.kts", "Main.java"}): kind = "java"
    # A dependency-free Node HTTP server needs no package.json. Prefer this
    # explicit server entry over index.html so its routes reach the isolated
    # runner. A generic index.js may be a browser asset, so is not sufficient.
    elif "server.js" in files: kind = "node"
    elif "vite" in frontend_deps and "next" not in frontend_deps:
        kind = "vite"
        source_subdir = "frontend"
    elif "frontend/package.json" in files:
        kind = "node"
        source_subdir = "frontend"
    elif files.intersection({"app.py", "main.py"}): kind = "python"
    elif "index.php" in files: kind = "php"
    elif "index.html" in files: kind = "html"
    else: kind = "unknown"
    return {
        "framework": kind,
        "source_subdir": source_subdir,
        "manifest_files": found,
        "preview_mode": "static" if kind == "html" else "requires_isolated_runner",
        "runnable_preview_available": kind == "html",
        "supported_by_detection": kind != "unknown",
        "message": "Dynamic project previews need a secure isolated runner; no project code was executed."
                   if kind != "html" else "Static HTML preview available.",
    }


def compatibility(workspace):
    """Advisory only: bounded source checks, never execute code or resolve URLs."""
    import re
    candidates = ("index.html", "frontend/index.html", "src/main.js", "src/main.jsx",
                  "src/main.ts", "src/main.tsx", "src/App.jsx", "src/App.tsx",
                  "src/App.js", "src/App.vue", "src/index.css", "src/api.js",
                  "frontend/src/main.jsx", "frontend/src/main.tsx",
                  "frontend/src/App.jsx", "frontend/src/App.tsx",
                  "frontend/src/index.css", "frontend/src/api.js",
                  "app.js", "script.js", "style.css", "styles.css", "server.js",
                  "main.py", "backend/main.py", "backend/server.py")
    checks = {
        "remote_asset": r"""(?:<(?:script|img|iframe|link|source)\b[^>]*?\b(?:src|href)\s*=\s*['"](?:https?:)?//|url\(\s*['"]?(?:https?:)?//|@import\s*['"](?:https?:)?//)""",
        "remote_api": r"""(?:\b(?:fetch|axios(?:\.(?:get|post|put|delete|patch))?|requests\.(?:get|post)|httpx\.(?:get|post)|WebSocket)\s*\(\s*['"](?:https?:|wss?:)?//|(?:API_URL|API_BASE_URL|baseURL|VITE_API_URL)\s*[:=]\s*['"]https?://)""",
    }
    findings = []
    scanned = 0
    for filename in candidates:
        try:
            source = workspaces.file_bytes(workspace, filename, 128000).decode("utf-8", errors="replace")
        except HTTPException as error:
            if error.status_code in {403, 404, 413}:
                continue
            raise
        scanned += 1
        for kind, pattern in checks.items():
            if re.search(pattern, source, re.IGNORECASE):
                findings.append({"kind": kind, "path": filename})
    return {"policy": "local_only", "external_runtime_network": False,
            "build_location": "github_actions_only_except_html",
            "supported_build_profiles": ["vite", "react", "approved_node_postgres"],
            "local_build_dependencies_required": False,
            "runtime_download_requires_admin": True,
            "assessment": "partial" if findings else "no_known_external_reference",
            "files_checked": scanned, "findings": findings,
            "exhaustive": False}
