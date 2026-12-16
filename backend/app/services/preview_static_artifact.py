"""Serve existing Vite/React dist assets from the bounded worker snapshot.

Reads bytes only: no dependency install, build hook, JavaScript or app process.
Every lookup stays under one dist directory with descriptor-pinned NOFOLLOW
opens. Caller retains existing owner/session/browser-lease authorization.
"""
import base64
import mimetypes
import os
from pathlib import Path, PurePosixPath
import re
import stat
from urllib.parse import unquote,urlsplit

MAX_ASSET_BYTES=2*1024*1024
EXTENSIONS={'.html','.htm','.js','.mjs','.css','.json','.svg','.png','.jpg','.jpeg',
            '.gif','.webp','.avif','.ico','.woff','.woff2','.ttf','.otf','.txt','.webmanifest'}

def artifact_root(source):
    root=Path(source)/'dist'
    entry=root/'index.html'
    if root.is_symlink() or not root.is_dir() or entry.is_symlink() or not entry.is_file():
        raise ValueError('Prepared dist/index.html is required')
    return str(root)

def _read(root,parts,*,max_bytes=MAX_ASSET_BYTES):
    flags=os.O_RDONLY|os.O_NOFOLLOW|os.O_CLOEXEC
    parent=os.open(root,flags|os.O_DIRECTORY)
    try:
        for component in parts[:-1]:
            child=os.open(component,flags|os.O_DIRECTORY,dir_fd=parent)
            os.close(parent);parent=child
        fd=os.open(parts[-1],flags|os.O_NONBLOCK,dir_fd=parent)
        try:
            info=os.fstat(fd)
            if not stat.S_ISREG(info.st_mode) or info.st_nlink!=1:
                raise ValueError('Regular unlinked asset required')
            if info.st_size>max_bytes:raise OverflowError()
            with os.fdopen(os.dup(fd),'rb') as stream:
                data=stream.read(max_bytes+1)
            if len(data)>max_bytes:raise OverflowError()
            return data
        finally:os.close(fd)
    finally:os.close(parent)

def fetch(root,path):
    status=200;kind='text/plain';body=b'Not found'
    try:
        if not isinstance(path,str) or len(path)>2048 or not path.startswith('/') or path.startswith('//'):
            raise ValueError()
        parsed=urlsplit(path)
        decoded=unquote(parsed.path,errors='strict')
        if parsed.scheme or parsed.netloc or parsed.fragment or '\\' in decoded or '%' in decoded or any(ord(c)<32 or ord(c)==127 for c in decoded):
            raise ValueError()
        relative=decoded.strip('/')
        parts=relative.split('/') if relative else ['index.html']
        if any(not part or part.startswith('.') for part in parts):raise ValueError()
        extension=PurePosixPath(parts[-1]).suffix.lower()
        if extension and extension not in EXTENSIONS:raise ValueError()
        try:body=_read(root,parts)
        except (FileNotFoundError,NotADirectoryError,IsADirectoryError):
            if relative.startswith('api/') or relative=='api':
                return {'status':503,'type':'application/json','body':base64.b64encode(b'{"detail":"No isolated API available"}').decode(),'mode':'prebuilt_static'}
            if extension:raise
            parts=['index.html'];body=_read(root,parts)
        kind=({'.js':'application/javascript','.mjs':'application/javascript','.css':'text/css','.woff2':'font/woff2','.avif':'image/avif'}.get(PurePosixPath(parts[-1]).suffix.lower())
              or mimetypes.guess_type(parts[-1])[0] or 'application/octet-stream')
    except OverflowError:
        status=413;body=b'Preview asset exceeds 2 MiB limit'
    except (ValueError,UnicodeError):
        status=400;body=b'Invalid preview asset path'
    except OSError:
        status=404;body=b'Not found'
    return {'status':status,'type':kind,'body':base64.b64encode(body).decode(),
            'mode':'prebuilt_static','entry_document':parts==['index.html'] if status==200 else False}

def rewrite_references(body,media_type,prefix,*,sandbox=False):
    """Rebase built root asset URLs under the existing short-lived ticket path."""
    if not re.fullmatch(r'/(?:preview/[A-Za-z0-9_=-]+|api/workspaces/[0-9a-f-]{36}/preview/live)/',prefix):
        raise ValueError('Invalid preview relay prefix')
    if media_type not in {'application/javascript','text/javascript','text/css'}:return body
    if len(prefix)>2100:raise ValueError('Invalid preview relay prefix')
    text=body.decode('utf-8')
    replacements=0
    def rebase(match,css=False):
        nonlocal replacements
        path=match.group(1) if css else match.group(2)
        # Already ticket-scoped paths must not be prefixed a second time.
        if path.startswith(prefix.lstrip('/')):return match.group(0)
        relative=urlsplit(path).path
        if any(part in {'','.','..'} or part.startswith('.') for part in relative.split('/')):
            return match.group(0)
        replacements+=1
        if replacements>512:raise ValueError('Preview reference limit exceeded')
        return 'url('+prefix+path+')' if css else match.group(1)+prefix+path+match.group(1)
    asset=r'(?:[A-Za-z0-9_./-]|%20)+\.(?:m?js|css|svg|png|jpe?g|gif|webp|avif|ico|woff2?|ttf|otf)(?:[?#][A-Za-z0-9_?=&%#./-]*)?'
    text=re.sub(r'(["\'])/('+asset+r')\1',rebase,text)
    if sandbox and media_type in {'application/javascript','text/javascript'}:
        text=re.sub(r'(["\'])/(api(?:/[A-Za-z0-9_./-]*)?(?:\?[A-Za-z0-9_?=&%./-]*)?)\1',rebase,text)
    if media_type=='text/css':
        text=re.sub(r'url\(\s*/('+asset+r')\s*\)',lambda m:rebase(m,css=True),text)
    result=text.encode('utf-8')
    if len(result)>MAX_ASSET_BYTES:raise ValueError('Preview response exceeds asset limit')
    return result


# Fixed browser simulation, inserted only into sandbox documents. No network I/O.
SANDBOX_BROWSER_MOCK = "(()=>{\"use strict\";\nconst base=new URL(document.baseURI);\nconst prefix=base.pathname.match(/^\\/preview\\/[A-Za-z0-9_=-]+\\//)?.[0];\nif(!prefix)return;\nconst original=window.fetch.bind(window);\nconst models={object:\"list\",data:[{id:\"preview-demo\",object:\"model\",owned_by:\"sandbox\"}]};\nfunction mock(method,url){\n if(![\"https:\",\"http:\"].includes(url.protocol))return null;\n const host=url.hostname, path=url.pathname;\n if(url.protocol!==\"https:\"||url.port||url.username||url.password)return null;\n if(host===\"generativelanguage.googleapis.com\"&&method===\"POST\"&&/^[/]v1(?:beta)?[/]models[/][A-Za-z0-9._-]+:generateContent$/.test(path))return {candidates:[{content:{role:\"model\",parts:[{text:\"[Sandbox simulation] Demo response; no external service contacted.\"}]},finishReason:\"STOP\"}],usageMetadata:{promptTokenCount:0,candidatesTokenCount:0,totalTokenCount:0}};\n if(![\"api.openai.com\",\"api.deepseek.com\"].includes(host))return null;\n if(method===\"GET\"&&[\"/v1/models\",\"/models\"].includes(path))return models;\n if(method===\"POST\"&&[\"/v1/chat/completions\",\"/chat/completions\"].includes(path))return {id:\"preview-demo\",object:\"chat.completion\",created:0,model:\"preview-demo\",choices:[{index:0,message:{role:\"assistant\",content:\"[Sandbox simulation] This is a demo response. No external service was contacted.\"},finish_reason:\"stop\"}],usage:{prompt_tokens:0,completion_tokens:0,total_tokens:0}};\n return null;\n}\nfunction classify(input,method){\n const raw=typeof input===\"string\"?input:input instanceof URL?input.href:input.url;\n const url=new URL(raw,base);\n if(url.origin===base.origin&&(url.pathname===\"/api\"||url.pathname.startsWith(\"/api/\")))return {local:base.origin+prefix+url.pathname.slice(1)+url.search};\n if(url.origin===base.origin&&url.pathname.startsWith(prefix))return {local:url.href};\n return {value:mock(method,url)};\n}\nfunction reply(value){return new Response(JSON.stringify(value===null?{error:{code:\"preview_integration_unavailable\",message:\"External network connections are restricted in preview. Use supported simulation or local test data. / الاتصالات الخارجية ممنوعة في المعاينة؛ استخدم محاكاة مدعومة أو بيانات محلية.\"}}:value),{status:value===null?503:200,headers:{\"Content-Type\":\"application/json\",\"X-Preview-Mock\":\"1\"}})}\nwindow.fetch=function(input,init){\n const method=String(init?.method||(input instanceof Request?input.method:\"GET\")).toUpperCase();\n let target;try{target=classify(input,method)}catch(e){return Promise.reject(e)}\n if(target.local){const options={...init,credentials:\"omit\",redirect:\"error\"};\n  const request=input instanceof Request?new Request(target.local,{method:input.method,headers:input.headers,body:[\"GET\",\"HEAD\"].includes(input.method)?undefined:input.clone().body,duplex:\"half\",signal:input.signal}):target.local;\n  return original(request,options).catch(async error=>{\n   if(error.name===\"AbortError\"||!new URL(target.local).pathname.startsWith(prefix+\"api/\"))throw error;\n   const check=await original(base.origin+prefix+\"api/__gateway_preview_access__\",{credentials:\"omit\",cache:\"no-store\",redirect:\"error\"}).catch(()=>null);\n   const expired=check&&[401,404,409].includes(check.status);\n   const message=expired?\"Preview session expired. Refresh the preview in Gateway, then try again. / انتهت جلسة المعاينة. حدّث المعاينة في جيتوي ثم أعد المحاولة.\":\"The preview could not reach its application API. / تعذّر الاتصال بخادم التطبيق داخل المعاينة.\";\n   return new Response(JSON.stringify({error:message}),{status:expired?401:503,headers:{\"Content-Type\":\"application/json\"}});\n  });}\n return Promise.resolve(reply(target.value));\n};\nwindow.addEventListener(\"error\",e=>{if(e instanceof ErrorEvent)console.warn(\"[Preview] Application JavaScript error\");});\n})();"

def sandbox_browser_bootstrap(*, simulate_external=True):
    # Local /api requests must always reach the actual isolated backend.
    # External service simulation is optional and never opens network access.
    script = SANDBOX_BROWSER_MOCK
    if not simulate_external:
        script = script.replace("return {value:mock(method,url)};", "return {value:null};")
    return '<script>'+script+'</script>'


SANDBOX_COMPATIBILITY = "(()=>{\"use strict\";\nfunction memoryStorage(){const data=new Map();return {get length(){return data.size},key:i=>[...data.keys()][i]??null,getItem:k=>data.get(String(k))??null,setItem:(k,v)=>{k=String(k);v=String(v);if(k.length>1024||v.length>65536||(!data.has(k)&&data.size>=128))throw new DOMException(\"Preview storage limit\",\"QuotaExceededError\");data.set(k,v)},removeItem:k=>data.delete(String(k)),clear:()=>data.clear()};}\nfor(const name of [\"localStorage\",\"sessionStorage\"]){try{window[name].getItem(\"__preview_probe__\")}catch{try{Object.defineProperty(window,name,{configurable:true,value:memoryStorage()})}catch{}}}\ntry{if(\"serviceWorker\" in navigator){const sw=navigator.serviceWorker; if(sw)Object.defineProperty(sw,\"register\",{configurable:true,value:()=>Promise.reject(new DOMException(\"Service workers disabled in isolated preview\",\"NotSupportedError\"))});}}catch{}\nlet panel=null;\nconst seen=new Set();\nfunction safeAsset(value){try{const u=new URL(value,document.baseURI);return (u.pathname.split(\"/\").pop()||\"entry\").replace(/[^a-zA-Z0-9_.-]/g,\"?\").slice(0,120)}catch{return \"unknown\"}}\nfunction diagnostic(message){if(seen.has(message)||seen.size>=8)return;seen.add(message);const show=()=>{if(!panel){panel=document.createElement(\"div\");panel.setAttribute(\"role\",\"alert\");panel.style.cssText=\"position:fixed;inset:12px auto auto 12px;max-width:calc(100% - 24px);z-index:2147483647;background:#20242c;color:white;padding:14px;border:1px solid #717985;border-radius:8px;font:14px system-ui;overflow-wrap:anywhere\";document.body.append(panel)}const item=document.createElement(\"div\");item.textContent=message;panel.append(item)};if(document.body)show();else document.addEventListener(\"DOMContentLoaded\",show,{once:true});}\nfunction referenceCategory(error){if(error?.name!==\"ReferenceError\")return \"\";const match=String(error.message||\"\").match(/^([A-Za-z_$][A-Za-z0-9_$]{0,63}) is not defined$/);return match?\" · undefined identifier: \"+match[1]:\"\";}\nfunction securityCategory(error){if(error?.name!==\"SecurityError\")return \"\";const message=String(error.message||\"\").slice(0,2048);if(/localStorage|sessionStorage|Storage is disabled/i.test(message))return \" · storage\";if(/pushState|replaceState|History|history state/i.test(message))return \" · history routing\";if(/IndexedDB|indexedDB/i.test(message))return \" · IndexedDB\";if(/cookie/i.test(message))return \" · browser cookies\";if(/service.?worker/i.test(message))return \" · service worker\";if(/cross.origin|blocked a frame|frame with origin/i.test(message))return \" · frame isolation\";return \" · browser security policy\";}\nwindow.addEventListener(\"error\",e=>{if(e.target instanceof HTMLScriptElement){const src=e.target.src;const name=safeAsset(src);diagnostic(\"Preview: script load failed: \"+name);try{const url=new URL(src),base=new URL(document.baseURI),prefix=base.pathname.match(/^\\/preview\\/[A-Za-z0-9_=-]+\\//)?.[0];if(url.origin!==base.origin||!prefix||!url.pathname.startsWith(prefix))return;fetch(url.href,{method:\"HEAD\",credentials:\"omit\"}).then(r=>diagnostic(\"Asset \"+name+\": HTTP \"+r.status+\" · \"+(r.headers.get(\"content-type\")||\"unknown\").split(\";\")[0])).catch(()=>diagnostic(\"Asset \"+name+\": network/CORS failure\"));}catch{}}else if(e instanceof ErrorEvent){const type=[\"TypeError\",\"ReferenceError\",\"SyntaxError\",\"RangeError\",\"SecurityError\"].includes(e.error?.name)?e.error.name:\"JavaScript error\";diagnostic(\"Preview: \"+type+referenceCategory(e.error)+securityCategory(e.error)+\" · \"+safeAsset(e.filename)+\":\"+Number(e.lineno||0)+\":\"+Number(e.colno||0));}},true);\nwindow.addEventListener(\"securitypolicyviolation\",e=>diagnostic(\"Preview: blocked by CSP · \"+String(e.effectiveDirective||\"unknown\").replace(/[^a-z-]/g,\"\").slice(0,60)));\nwindow.addEventListener(\"unhandledrejection\",e=>diagnostic(\"Preview: rejected initialization · \"+([\"TypeError\",\"ReferenceError\",\"SyntaxError\",\"SecurityError\"].includes(e.reason?.name)?e.reason.name:\"Promise rejection\")+securityCategory(e.reason)));\nsetTimeout(()=>{const root=document.getElementById(\"root\")||document.getElementById(\"app\");if(root&&!root.childElementCount&&!root.textContent.trim())diagnostic(\"Preview: application has not rendered after 15s.\");},15000);\n})();"

PREVIEW_ACTIVITY = r"""(()=>{const base=new URL(document.baseURI),prefix=base.pathname.match(/^\/preview\/[A-Za-z0-9_=-]+\//)?.[0];if(!prefix)return;
const relay=window.fetch.bind(window);let last=-Infinity;
function activity(event){if(!event.isTrusted||document.visibilityState!=="visible"||performance.now()-last<10000)return;last=performance.now();relay(base.origin+prefix+"api/__gateway_preview_activity__",{method:"POST",credentials:"omit",redirect:"error",cache:"no-store"}).catch(()=>{});}
for(const event of ["pointerdown","keydown","wheel","touchstart"])window.addEventListener(event,activity,{capture:true,passive:true});
})();"""

def sandbox_compatibility_bootstrap(*, dynamic=False):
    return '<script>'+SANDBOX_COMPATIBILITY+'</script><script>'+SANDBOX_XHR+'</script>'+('<script>'+PREVIEW_ACTIVITY+'</script>' if dynamic else '')

SANDBOX_XHR = "(()=>{const base=new URL(document.baseURI),prefix=base.pathname.match(/^\\/preview\\/[A-Za-z0-9_=-]+\\//)?.[0];if(!prefix)return;const open=XMLHttpRequest.prototype.open;XMLHttpRequest.prototype.open=function(method,url,...args){const target=new URL(String(url),base);if(target.origin===base.origin&&(target.pathname===\"/api\"||target.pathname.startsWith(\"/api/\")))url=base.origin+prefix+target.pathname.slice(1)+target.search;return open.call(this,method,url,...args)};})();"
