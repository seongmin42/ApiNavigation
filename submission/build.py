"""제출물 만들기 — submission/out/ 에 PDF · 한 파일 HTML · 소스 zip · (있으면) 시연 영상을 모은다.

  python3 submission/build.py              # 전부
  python3 submission/build.py --no-video   # 시연 영상 복사 빼고
  python3 submission/build.py --only poster|description|evidence|guide|source

- HTML 원본(01-poster, 02-description, 04-evidence)은 assets/ 를 상대 경로로 읽는다. 제출용 HTML 은 그림 · 글꼴 · CSS 를 안에 넣은 한 파일이다.
- 글꼴은 frontend 의 @fontsource(IBM Plex Sans KR / Mono) 조각 중 문서에 쓰인 글자만 남겨(fontTools) 넣는다.
- PDF 는 시스템 Chrome 으로 인쇄(render.mjs). 포스터는 A1(594×841mm) 실제 크기.
- 소스 zip 은 git 이 추적하거나 무시하지 않는 파일(+ 서브모듈 demo/mes-service)만 담는다. .env · .run · backend/data · node_modules 는 빠진다.
"""
import base64, io, json, os, re, shutil, subprocess, sys, zipfile
from datetime import datetime

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
OUT = os.path.join(HERE, 'out')
NODE = shutil.which('node') or 'node'

DOCS = {
    'poster': ('01-poster/poster.html', '01_포스터_ApiNavigation_A1'),
    'description': ('02-description/description.html', '02_AX결과물설명서_ApiNavigation'),
    'evidence': ('04-evidence/evidence.html', '04_성과증빙자료_ApiNavigation'),
}
SRC_DIR = '03_AX결과물_ApiNavigation'
GUIDE = (os.path.join(ROOT, 'docs/manual/user.html'), '05_사용자가이드_ApiNavigation')
VIDEO = os.path.join(ROOT, '.run/video/final/ApiNavigation-시연.mp4')
IMG_MAX_W = 1800


def log(*a):
    print(*a, flush=True)


# ── 글꼴: 쓰인 글자만 ──────────────────────────────────────────────
def parse_ranges(s):
    out = []
    for part in s.split(','):
        part = part.strip().upper().replace('U+', '')
        if not part:
            continue
        if '-' in part:
            a, b = part.split('-')
            out.append((int(a, 16), int(b, 16)))
        elif '?' in part:
            out.append((int(part.replace('?', '0'), 16), int(part.replace('?', 'F'), 16)))
        else:
            out.append((int(part, 16), int(part, 16)))
    return out


def font_faces(fonts_css_path):
    """fonts.css 의 @import 를 따라가 @font-face 조각 목록을 만든다."""
    faces = []
    base = os.path.dirname(fonts_css_path)
    for imp in re.findall(r"@import url\('([^']+)'\)", open(fonts_css_path, encoding='utf-8').read()):
        css_path = os.path.normpath(os.path.join(base, imp))
        css_dir = os.path.dirname(css_path)
        for block in re.findall(r'@font-face\s*{([^}]*)}', open(css_path, encoding='utf-8').read()):
            fam = re.search(r"font-family:\s*'([^']+)'", block).group(1)
            wt = re.search(r'font-weight:\s*(\d+)', block).group(1)
            woff = re.search(r"url\(([^)]+\.woff)\)\s*format\('woff'\)", block)
            ur = re.search(r'unicode-range:\s*([^;]+);', block)
            if not woff:
                continue
            faces.append({'family': fam, 'weight': wt, 'woff': os.path.normpath(os.path.join(css_dir, woff.group(1))),
                          'ranges': parse_ranges(ur.group(1)) if ur else [(0, 0x10FFFF)], 'range_css': ur.group(1).strip() if ur else None})
    return faces


_subset_cache = {}


def subset_woff(path, codepoints):
    from fontTools import subset
    from fontTools.ttLib import TTFont
    key = (path, tuple(sorted(codepoints)))
    if key in _subset_cache:
        return _subset_cache[key]
    font = TTFont(path)
    opts = subset.Options()
    opts.flavor = 'woff'
    opts.layout_features = ['*']
    opts.name_IDs = ['*']
    opts.notdef_outline = True
    sub = subset.Subsetter(opts)
    sub.populate(unicodes=codepoints)
    sub.subset(font)
    buf = io.BytesIO()
    font.flavor = 'woff'
    font.save(buf)
    _subset_cache[key] = buf.getvalue()
    return _subset_cache[key]


def inline_fonts(text):
    used = {ord(c) for c in text} | set(range(0x20, 0x7F))
    rules, total = [], 0
    for f in font_faces(os.path.join(HERE, 'assets/fonts.css')):
        cps = [c for c in used if any(a <= c <= b for a, b in f['ranges'])]
        if not cps:
            continue
        data = subset_woff(f['woff'], cps)
        total += len(data)
        rng = f"unicode-range: {f['range_css']};" if f['range_css'] else ''
        rules.append(f"@font-face{{font-family:'{f['family']}';font-style:normal;font-display:block;font-weight:{f['weight']};"
                     f"src:url(data:font/woff;base64,{base64.b64encode(data).decode()}) format('woff');{rng}}}")
    return '\n'.join(rules), total


# ── 그림 ──────────────────────────────────────────────────────────
def inline_image(path):
    from PIL import Image
    im = Image.open(path)
    if im.width > IMG_MAX_W:
        im = im.resize((IMG_MAX_W, round(im.height * IMG_MAX_W / im.width)), Image.LANCZOS)
    im = im.convert('RGB').quantize(colors=256, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.NONE)
    buf = io.BytesIO()
    im.save(buf, 'PNG', optimize=True)
    return 'data:image/png;base64,' + base64.b64encode(buf.getvalue()).decode()


def build_single_html(src_path, out_path):
    html = open(src_path, encoding='utf-8').read()
    d = os.path.dirname(src_path)
    base_css = open(os.path.join(HERE, 'assets/base.css'), encoding='utf-8').read()
    fonts, fbytes = inline_fonts(html + base_css)
    html = html.replace('<link rel="stylesheet" href="../assets/fonts.css">', f'<style>\n{fonts}\n</style>')
    html = html.replace('<link rel="stylesheet" href="../assets/base.css">', f'<style>\n{base_css}</style>')

    def img(m):
        return m.group(1) + inline_image(os.path.normpath(os.path.join(d, m.group(2)))) + m.group(3)
    html = re.sub(r'(<img[^>]*?src=")(\.\./assets/[^"]+)(")', img, html)
    assert '../assets/' not in html, '남은 상대 경로가 있습니다'
    open(out_path, 'w', encoding='utf-8').write(html)
    log(f'  HTML {os.path.basename(out_path)}  {os.path.getsize(out_path) / 1e6:.1f}MB (글꼴 {fbytes / 1e6:.2f}MB)')


def render(mode, html, out, *args):
    # 가끔 Chrome 이 멈추는 경우가 있어(다른 Chrome · ffmpeg 와 겹칠 때) 시간 제한 후 한 번 더
    for attempt in (1, 2):
        try:
            subprocess.run([NODE, os.path.join(HERE, 'render.mjs'), mode, html, out, *map(str, args)], check=True, cwd=HERE, timeout=120)
            return
        except subprocess.TimeoutExpired:
            log(f'  ⚠ 렌더링 시간 초과 — {"다시 시도" if attempt == 1 else "실패"}')
    raise SystemExit(f'렌더링 실패: {html}')


def build_doc(key):
    src, name = DOCS[key]
    src_path = os.path.join(HERE, src)
    log(f'● {name}')
    render('pdf', src_path, os.path.join(OUT, name + '.pdf'))
    log(f'  PDF  {name}.pdf  {os.path.getsize(os.path.join(OUT, name + ".pdf")) / 1e6:.1f}MB')
    if key == 'poster':
        render('png', src_path, os.path.join(OUT, name + '_미리보기.png'), 2245, 3179, 0.6)
        log(f'  PNG  {name}_미리보기.png')
    build_single_html(src_path, os.path.join(OUT, name + '.html'))


# ── 소스 ──────────────────────────────────────────────────────────
SECRET_PATTERNS = [
    (r'AIza[0-9A-Za-z_\-]{30,}', 'Google API 키'), (r'sk-[A-Za-z0-9]{20,}', 'OpenAI 형식 키'),
    (r'-----BEGIN [A-Z ]*PRIVATE KEY-----', '개인 키'), (r'gh[pousr]_[A-Za-z0-9]{30,}', 'GitHub 토큰'),
    (r'xox[abpr]-[A-Za-z0-9-]{10,}', 'Slack 토큰'),
]


def git_files(repo, prefix=''):
    out = subprocess.run(['git', '-C', repo, 'ls-files', '-z', '--cached', '--others', '--exclude-standard'],
                         capture_output=True, check=True).stdout.decode().split('\0')
    return [prefix + f for f in out if f and os.path.isfile(os.path.join(repo, f))]


def build_source(with_video):
    log('● 소스 zip')
    d = os.path.join(OUT, SRC_DIR)
    os.makedirs(d, exist_ok=True)
    files = git_files(ROOT) + git_files(os.path.join(ROOT, 'demo/mes-service'), 'demo/mes-service/')
    files = sorted(set(f for f in files if not f.startswith('submission/out/') and not os.path.basename(f).startswith('.env')))
    warn = []
    zpath = os.path.join(d, 'ApiNavigation_소스.zip')
    with zipfile.ZipFile(zpath, 'w', zipfile.ZIP_DEFLATED) as z:
        for f in files:
            p = os.path.join(ROOT, f)
            z.write(p, 'ApiNavigation/' + f)
            if os.path.getsize(p) < 2_000_000:
                try:
                    t = open(p, encoding='utf-8').read()
                except (UnicodeDecodeError, OSError):
                    continue
                for pat, label in SECRET_PATTERNS:
                    if re.search(pat, t):
                        warn.append(f'{f}: {label} 형식 문자열')
    log(f'  ApiNavigation_소스.zip  파일 {len(files)}개 · {os.path.getsize(zpath) / 1e6:.1f}MB')
    for w in warn:
        log('  ⚠ ' + w)
    if not warn:
        log('  비밀 값 형식 검사: 걸린 것 없음')
    shutil.copy(os.path.join(HERE, '03-deliverable/README.md'), os.path.join(d, 'README.md'))
    if with_video and os.path.exists(VIDEO):
        # 선택 제출물 06 — 메일 첨부 zip 과 따로 보낸다(대용량)
        for old in ('ApiNavigation_시연영상.mp4', 'ApiNavigation_시연영상.srt'):
            if os.path.exists(os.path.join(d, old)):
                os.remove(os.path.join(d, old))
        shutil.copy(VIDEO, os.path.join(OUT, '06_시연영상_ApiNavigation.mp4'))
        srt = VIDEO.replace('.mp4', '.srt')
        if os.path.exists(srt):
            shutil.copy(srt, os.path.join(OUT, '06_시연영상_ApiNavigation.srt'))
        mt = datetime.fromtimestamp(os.path.getmtime(VIDEO)).strftime('%m-%d %H:%M')
        log(f'  시연 영상 복사 ({mt} 제작본, {os.path.getsize(VIDEO) / 1e6:.0f}MB)')
    elif with_video:
        log('  시연 영상 없음 (.run/video/final) — 건너뜀')


def build_guide():
    """(선택 제출) 사용자 매뉴얼 docs/manual/user.html → PDF · 한 파일 HTML"""
    src, name = GUIDE
    log(f'● {name}')
    d = os.path.dirname(src)
    html = open(src, encoding='utf-8').read()
    css = open(os.path.join(d, 'manual.css'), encoding='utf-8').read()
    fonts, fbytes = inline_fonts(html + css)
    html = html.replace('<link rel="stylesheet" href="manual.css">', f'<style>\n{fonts}\n{css}</style>')
    html = re.sub(r'(<img[^>]*?src=")(img/[^"]+)(")', lambda m: m.group(1) + inline_image(os.path.join(d, m.group(2))) + m.group(3), html)
    html = html.replace('href="developer.html', 'title="소스 zip 의 docs/manual/developer.html" href="developer.html')
    out = os.path.join(OUT, name + '.html')
    open(out, 'w', encoding='utf-8').write(html)
    log(f'  HTML {name}.html  {os.path.getsize(out) / 1e6:.1f}MB (글꼴 {fbytes / 1e6:.2f}MB)')
    # 매뉴얼 CSS 는 글꼴을 싣지 않으므로 글꼴을 넣은 한 파일 HTML 로 PDF 를 찍는다
    render('pdf', out, os.path.join(OUT, name + '.pdf'))
    log(f'  PDF  {name}.pdf  {os.path.getsize(os.path.join(OUT, name + ".pdf")) / 1e6:.1f}MB')


def main():
    args = sys.argv[1:]
    only = args[args.index('--only') + 1] if '--only' in args else None
    os.makedirs(OUT, exist_ok=True)
    for key in DOCS:
        if not only or only == key:
            build_doc(key)
    if not only or only == 'guide':
        build_guide()
    if not only or only == 'source':
        build_source('--no-video' not in args)
    shutil.copy(os.path.join(HERE, 'README.md'), os.path.join(OUT, 'README.md'))
    log(f'완료 → {OUT}')


if __name__ == '__main__':
    main()
