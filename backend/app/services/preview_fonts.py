"""One operator-provisioned font library, served as bounded ticket-owned assets.
No remote requests or package installation from a preview process.
"""
import html
import json
from pathlib import Path
import re
from urllib.parse import parse_qs, urlsplit

FONT_ROOT = Path('/var/lib/opencode-preview-library/fonts')
FAMILIES = {
    'cairo': 'Cairo',
    'tajawal': 'Tajawal',
    'amiri': 'Amiri',
    'almarai': 'Almarai',
    'changa': 'Changa',
    'noto-sans-arabic': 'Noto Sans Arabic',
    'noto-naskh-arabic': 'Noto Naskh Arabic',
    'noto-kufi-arabic': 'Noto Kufi Arabic',
    'ibm-plex-sans-arabic': 'IBM Plex Sans Arabic',
    'inter': 'Inter',
    'roboto': 'Roboto',
    'open-sans': 'Open Sans',
    'montserrat': 'Montserrat',
    'lato': 'Lato',
    'poppins': 'Poppins',
    'source-sans-3': 'Source Sans 3',
}
FAMILY_SLUGS = {value.casefold(): key for key, value in FAMILIES.items()}
PREFIX = '__gateway_fonts__/'
FONT_FILE = re.compile(r'[a-z0-9-]{1,180}\.woff2')
GOOGLE_CSS = re.compile(r'(?:https:)?//fonts\.googleapis\.com/css2?\?[^"\'<>\s)]+')

def _read(parts):
    from .preview_static_artifact import _read as safe_read
    return safe_read(str(FONT_ROOT), parts)

def _available(slug):
    try:
        return bool(_read([slug, 'index.css']))
    except (OSError, ValueError, OverflowError):
        return False

def rewrite_google_fonts(body, relay_prefix):
    """Rewrite only known Google stylesheet requests to installed local fonts."""
    if not re.fullmatch(r'/preview/[A-Za-z0-9_=-]+/', relay_prefix or ''):
        return body
    text = body.decode('utf-8')
    count = 0
    def replace(match):
        nonlocal count
        count += 1
        if count > 64:
            return match.group(0)
        url = html.unescape(match.group(0))
        try:
            parsed = urlsplit('https:' + url if url.startswith('//') else url)
            if parsed.scheme != 'https' or parsed.netloc != 'fonts.googleapis.com' or parsed.path not in ('/css', '/css2'):
                return match.group(0)
            families = parse_qs(parsed.query, max_num_fields=64).get('family', [])
            slugs = []
            for family in families:
                for name in family.split('|'):
                    slug = FAMILY_SLUGS.get(name.partition(':')[0].strip().casefold())
                    if not slug or not _available(slug):
                        # Keep installed faces usable even if another requested
                        # family is not approved or not installed. CSS fallback
                        # remains the customer's choice; no remote font fetch.
                        continue
                    if slug not in slugs:
                        slugs.append(slug)
            if not slugs:
                return match.group(0)
            return relay_prefix + PREFIX + 'bundle.css?families=' + ','.join(slugs)
        except (ValueError, UnicodeError):
            return match.group(0)
    return GOOGLE_CSS.sub(replace, text).encode('utf-8')

def fetch(path):
    """Read only approved family stylesheets and WOFF2 files, never client paths."""
    parsed = urlsplit(path)
    if parsed.scheme or parsed.netloc or parsed.fragment or not parsed.path.startswith('/'+PREFIX):
        raise ValueError('Invalid font asset')
    parts = parsed.path[len('/'+PREFIX):].split('/')
    if parts == ['bundle.css']:
        query = parse_qs(parsed.query, max_num_fields=1)
        if set(query) != {'families'} or len(query['families']) != 1:
            raise ValueError('Invalid font families')
        slugs = query['families'][0].split(',')
        if not 1 <= len(slugs) <= len(FAMILIES) or len(set(slugs)) != len(slugs):
            raise ValueError('Invalid font families')
        if any(slug not in FAMILIES or not _available(slug) for slug in slugs):
            raise FileNotFoundError('Font family not installed')
        return ''.join('@import url("./'+slug+'/index.css");\n' for slug in slugs).encode(), 'text/css'
    if parsed.query or len(parts) < 2 or parts[0] not in FAMILIES:
        raise ValueError('Invalid font asset')
    if len(parts) == 2 and parts[1] == 'index.css':
        return _read(parts), 'text/css'
    if len(parts) == 3 and parts[1] == 'files' and FONT_FILE.fullmatch(parts[2]):
        return _read(parts), 'font/woff2'
    raise ValueError('Invalid font asset')


def inline_google_fonts(body):
    """Small HTML srcdoc has no relay ticket. Inline only requested local faces,
    within a fixed payload budget, and never contact a remote font service.
    """
    import base64
    used = 0
    max_payload = 2 * 1024 * 1024
    def replace(match):
        nonlocal used
        candidate = rewrite_google_fonts(match.group(0).encode(), '/preview/inline/').decode()
        if not candidate.startswith('/preview/inline/'+PREFIX+'bundle.css?'):
            return match.group(0)
        slugs = parse_qs(urlsplit(candidate).query).get('families',[''])[0].split(',')
        try:
            sheets = []
            size = 0
            for slug in slugs:
                sheet = _read([slug,'index.css']).decode('utf-8')
                def embed(face):
                    nonlocal size
                    raw = _read([slug,'files',face.group(1)])
                    size += (len(raw)+2)//3*4
                    if used+size > max_payload:
                        raise OverflowError()
                    return "url('data:font/woff2;base64,"+base64.b64encode(raw).decode()+"')"
                # Keep the four most useful weights for direct, small HTML.
                sheet = re.sub(r'@font-face\{[^{}]*font-weight:(?:100|200|300|500|800|900);[^{}]*\}', '', sheet)
                sheet = re.sub(r"url\('\./files/([a-z0-9-]+\.woff2)'\)", embed, sheet)
                sheets.append(sheet)
            css = '\n'.join(sheets).encode()
            data = 'data:text/css;base64,'+base64.b64encode(css).decode()
            if used+len(data)>max_payload:
                return match.group(0)
            used += len(data)
            return data
        except (OSError, ValueError, OverflowError, UnicodeError):
            return match.group(0)
    return GOOGLE_CSS.sub(replace, body)


def inventory():
    """Report installed approved families, never read or execute customer files."""
    import stat
    if FONT_ROOT.is_symlink() or not FONT_ROOT.is_dir():
        return []
    result = []
    for slug, name in FAMILIES.items():
        directory = FONT_ROOT / slug / "files"
        if not _available(slug) or directory.is_symlink() or (FONT_ROOT / slug).is_symlink():
            continue
        count = size = 0
        try:
            for entry in directory.iterdir():
                if not FONT_FILE.fullmatch(entry.name):
                    continue
                info = entry.lstat()
                if stat.S_ISREG(info.st_mode) and info.st_nlink == 1:
                    count += 1
                    size += info.st_size
        except OSError:
            continue
        if not count:
            continue
        version = None
        try:
            from .preview_static_artifact import _read as safe_read
            metadata = json.loads(safe_read(str(FONT_ROOT), [slug, "version.json"], max_bytes=4096))
            if isinstance(metadata, dict) and metadata.get("package") == "@fontsource/" + slug:
                candidate = metadata.get("version")
                if isinstance(candidate, str) and re.fullmatch(r"\d{1,8}\.\d{1,8}\.\d{1,8}", candidate):
                    version = candidate
        except (OSError, ValueError, OverflowError, RecursionError):
            pass
        result.append({"name": name, "version": version, "files": count, "bytes": size})
    return result
