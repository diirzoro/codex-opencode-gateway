"""One operator-provisioned font library, served as bounded ticket-owned assets.
No remote requests or package installation from a preview process.
"""
import html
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
                        return match.group(0)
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
