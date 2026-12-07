#!/usr/bin/env python3
"""Administrator-only provisioning for the one shared preview font library.

No customer input, runtime network requests, npm install, or executable hooks.
Public Fontsource packages are fetched over HTTPS, integrity checked, and reduced
to validated WOFF2 faces and licenses. Existing families are not overwritten.
"""
import argparse
import base64
import hashlib
import io
import json
import os
from pathlib import Path
import re
import sys
import tarfile
import tempfile
from urllib.parse import quote, urlsplit
from urllib.request import build_opener, HTTPRedirectHandler

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'backend'))
from app.services.preview_fonts import FONT_ROOT, FAMILIES, FONT_FILE

MAX_PACKAGE = 16 * 1024 * 1024
MAX_TOTAL = 96 * 1024 * 1024
MAX_FONT = 2 * 1024 * 1024
UNICODE_RANGE = re.compile(r'[Uu]\+[0-9A-Fa-f?]{1,6}(?:-[0-9A-Fa-f]{1,6})?(?:\s*,\s*[Uu]\+[0-9A-Fa-f?]{1,6}(?:-[0-9A-Fa-f]{1,6})?)*')

class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None

def get(url, limit):
    parsed = urlsplit(url)
    if parsed.scheme != 'https' or parsed.netloc != 'registry.npmjs.org' or parsed.query or parsed.fragment:
        raise ValueError('Unexpected font registry URL')
    with build_opener(NoRedirect).open(url, timeout=45) as response:
        data = response.read(limit + 1)
    if len(data) > limit:
        raise ValueError('Font package exceeds bounded download')
    return data

def package(slug):
    name = '@fontsource/' + slug
    metadata = json.loads(get('https://registry.npmjs.org/' + quote(name, safe='') + '/latest', 1024*1024))
    version = metadata['version']
    if metadata['name'] != name or not re.fullmatch(r'\d+\.\d+\.\d+', version):
        raise ValueError('Unexpected package metadata')
    info = metadata['dist']
    expected = 'https://registry.npmjs.org/' + name + '/-/' + slug + '-' + version + '.tgz'
    if info['tarball'] != expected:
        raise ValueError('Unexpected tarball')
    data = get(expected, MAX_PACKAGE)
    if info['integrity'] != 'sha512-' + base64.b64encode(hashlib.sha512(data).digest()).decode():
        raise ValueError('Font archive integrity mismatch')
    result = {}
    total = 0
    with tarfile.open(fileobj=io.BytesIO(data), mode='r:gz') as archive:
        for i, member in enumerate(archive):
            if i >= 10000:
                raise ValueError('Too many font archive entries')
            if not member.isfile() or not member.name.startswith('package/'):
                continue
            rel = member.name[8:]
            wanted = (rel in ('LICENSE', 'LICENSE.txt', 'OFL.txt') or
                      re.fullmatch(r'[1-9]00(?:-italic)?\.css', rel) or
                      (rel.startswith('files/') and FONT_FILE.fullmatch(rel[6:])))
            if not wanted:
                continue
            if rel in result or not 0 < member.size <= MAX_FONT:
                raise ValueError('Invalid font archive member')
            total += member.size
            if total > MAX_PACKAGE:
                raise ValueError('Font archive exceeds expansion budget')
            raw = archive.extractfile(member).read(MAX_FONT+1)
            if len(raw) != member.size:
                raise ValueError('Truncated font archive member')
            result[rel] = raw
    return version, result

def prepare(slug, family, entries):
    faces, files = [], {}
    for name, body in sorted(entries.items()):
        match = re.fullmatch(r'([1-9]00)(-italic)?\.css', name)
        if not match:
            continue
        weight, italic = match.groups()
        style = 'italic' if italic else 'normal'
        for block in re.findall(r'@font-face\s*\{([^{}]+)\}', body.decode('utf-8')):
            source = re.search(r'url\(\s*["\']?\.?/?(files/[a-z0-9-]+\.woff2)["\']?\s*\)', block)
            if not source:
                continue
            rel = source.group(1)
            raw = entries.get(rel)
            if not raw or not raw.startswith(b'wOF2') or not rel.startswith('files/'+slug+'-'):
                raise ValueError('Invalid WOFF2 asset')
            # Do not copy raw upstream CSS. Only generate a bounded safe face.
            unicode = re.search(r'unicode-range\s*:\s*([^;]+)', block)
            if unicode and not UNICODE_RANGE.fullmatch(unicode.group(1).strip()):
                raise ValueError('Invalid Unicode range')
            files[rel] = raw
            faces.append("@font-face{font-family:'"+family+"';font-style:"+style+
                         ";font-weight:"+weight+";font-display:swap;src:url('./"+rel+
                         "') format('woff2');"+("unicode-range:"+unicode.group(1).strip()+";" if unicode else "")+"}")
    license_file = next((entries[x] for x in ('LICENSE','LICENSE.txt','OFL.txt') if x in entries),None)
    if not faces or not license_file:
        raise ValueError('Missing font faces or redistribution license')
    files['index.css'] = ('\n'.join(faces)+'\n').encode()
    files['LICENSE.txt'] = license_file
    return files

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('--output',type=Path,default=FONT_ROOT)
    args=parser.parse_args()
    root=args.output
    root.mkdir(parents=True,exist_ok=True,mode=0o755)
    if root.is_symlink() or not root.is_dir():
        raise SystemExit('Unsafe font library root')
    total=sum(p.stat().st_size for p in root.rglob('*') if p.is_file() and not p.is_symlink())
    failed=[]
    for slug,family in FAMILIES.items():
        dest=root/slug
        if dest.is_symlink():
            raise SystemExit('Unsafe family directory')
        if dest.exists():
            print('EXISTS',slug,flush=True)
            continue
        try:
            version,entries=package(slug)
            files=prepare(slug,family,entries)
            files['version.json']=json.dumps({'package':'@fontsource/'+slug,'version':version}).encode()
            size=sum(map(len,files.values()))
            if total+size>MAX_TOTAL:
                raise ValueError('Shared font library exceeds 96 MiB')
            with tempfile.TemporaryDirectory(dir=root,prefix='.font-stage-') as tmp:
                stage=Path(tmp)/slug
                stage.mkdir(mode=0o755)
                for name,data in files.items():
                    target=stage/name
                    target.parent.mkdir(parents=True,exist_ok=True,mode=0o755)
                    target.write_bytes(data)
                    target.chmod(0o644)
                os.rename(stage,dest)
            total+=size
            print('INSTALLED',slug,version,size,flush=True)
        except Exception as error:
            failed.append(slug)
            print('FAILED',slug,type(error).__name__,str(error)[:180],flush=True)
    print('TOTAL_BYTES',total,flush=True)
    if failed:
        raise SystemExit('Incomplete font library: '+', '.join(failed))

if __name__ == '__main__':
    main()
