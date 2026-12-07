"""Conventional Node/PostgreSQL preview contract; no shell or host execution."""
import json
import re

ENTRY = re.compile(r"(?:[A-Za-z0-9_-]+/)*[A-Za-z0-9_-][A-Za-z0-9_.-]*\.(?:js|cjs|mjs)\Z")

def profile(manifest):
    if not isinstance(manifest, dict):
        return None
    deps = manifest.get("dependencies")
    scripts = manifest.get("scripts")
    if not isinstance(deps, dict) or "pg" not in deps or not isinstance(scripts, dict):
        return None
    def entry(key, suffix=""):
        command = scripts.get(key)
        if not isinstance(command, str) or not command.startswith("node "):
            return None
        value = command[5:]
        if suffix:
            if not value.endswith(suffix):
                return None
            value = value[:-len(suffix)]
        if value.startswith("-") or len(value) > 200 or not ENTRY.fullmatch(value) or any(part in {".", ".."} for part in value.split("/")):
            return None
        return value
    start = entry("start")
    api = entry("start:api") if "start:api" in scripts else None
    migration = entry("db:migrate", " up") if "db:migrate" in scripts else None
    if not start or ("start:api" in scripts and not api) or ("db:migrate" in scripts and not migration) or api == start:
        return None
    return {"start": start, "api": api, "migration": migration}

def from_source(root):
    path = root / "package.json"
    if not path.is_file() or path.stat().st_size > 250000:
        return None
    try:
        config = profile(json.loads(path.read_text(encoding="utf-8-sig")))
    except (ValueError, OSError):
        return None
    if not config or not all((root / path).is_file() for path in config.values() if path):
        return None
    return config

def runtime_script(config, *, prebuilt=False):
    from .preview_react_build import INSTALL_SCRIPT
    driver = "const cp=require('child_process');const root='/workspace';const env={PATH:process.env.PATH,HOME:'/tmp',TMPDIR:'/tmp',NODE_ENV:'production',NODE_OPTIONS:'--max-old-space-size=256'};" if prebuilt else INSTALL_SCRIPT
    return driver + "const previewConfig=" + json.dumps(config, separators=(",", ":")) + ";" + r'''
const runtimeEnv={...env,PORT:'8080',HOST:'0.0.0.0',PG_PORT:'4003',
 API_TARGET:'http://127.0.0.1:4003',PGHOST:'127.0.0.1',PGPORT:'5432',
 PGUSER:'preview',PGPASSWORD:'preview_only',PGDATABASE:'preview',
 DATABASE_URL:'postgresql://preview:preview_only@127.0.0.1:5432/preview',
 PREVIEW_SANDBOX:'1',SANDBOX_MODE:'1'};
if(previewConfig.migration){
 const r=cp.spawnSync('node',[previewConfig.migration,'up'],{cwd:root,env:runtimeEnv,
  encoding:'utf8',timeout:45000,maxBuffer:100000});
 if(r.status!==0){process.stderr.write((r.stderr||r.stdout||'Preview migration failed').slice(-8000));process.exit(1);}
}
const children=[];
function shutdown(code){for(const child of children){try{child.kill()}catch{}}process.exit(code);}
function start(file,childEnv){
 const child=cp.spawn('node',[file],{cwd:root,env:childEnv,stdio:'inherit'});
 children.push(child);child.on('error',()=>shutdown(1));child.on('exit',()=>shutdown(1));
}
process.on('SIGTERM',()=>shutdown(0));process.on('SIGINT',()=>shutdown(0));
if(previewConfig.api)start(previewConfig.api,{...runtimeEnv,PORT:'4003'});
start(previewConfig.start,runtimeEnv);
'''.replace('\n',' ')
