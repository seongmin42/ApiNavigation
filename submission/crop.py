"""제출물 그림용 잘라내기 — assets/shots(2배율 캡처) → assets/fig. 좌표는 CSS px(1440 폭 기준)."""
from PIL import Image
import sys, os
HERE = os.path.dirname(os.path.abspath(__file__))
S, F = os.path.join(HERE, 'assets/shots'), os.path.join(HERE, 'assets/fig')
CROPS = {
  # 이름: (원본, x0, y0, x1, y1)
  'pg-flow':       ('playground-compare', 240, 400, 1410, 936),
  'pg-table':      ('playground-compare', 240, 1080, 1410, 1205),
  'pg-result':     ('playground-compare', 240, 948, 1410, 1205),
  'pg-full':       ('playground-compare', 216, 150, 1420, 1210),
  'pg-multi-flow': ('playground-multi',   240, 400, 1410, 932),
  'pg-multi-full': ('playground-multi',   216, 150, 1420, 1210),
  'enrich':        ('enrichment',         216, 150, 1420, 720),
  'enrich-detail': ('enrichment',         548, 205, 1412, 735),
  'catalog':       ('catalog',            216, 60, 1420, 560),
  'services':      ('services',           216, 60, 1420, 560),
  'service-form':  ('service-form',       216, 60, 1420, 420),
  'guide':         ('guide',              216, 60, 1420, 1100),
  'demand':        ('demand',             216, 60, 1420, 820),
  'overview':      ('overview',           216, 60, 1420, 720),
  'profiles':      ('profiles',           216, 60, 1420, 520),
  'wizard':        ('profile-wizard',     216, 60, 1420, 560),
  'set-engine':    ('settings-engine',    216, 60, 1420, 960),
  'set-llm':       ('settings-llm',       216, 60, 1420, 560),
  'jenkins-stage': ('jenkins-stage',      0, 0, 1440, 820),
  'jenkins-console': ('jenkins-console',  0, 0, 1440, 820),
}
only = sys.argv[1:]
for name, (src, x0, y0, x1, y1) in CROPS.items():
    if only and name not in only: continue
    im = Image.open(os.path.join(S, src + '.png'))
    k = im.width / 1440
    box = tuple(int(v * k) for v in (x0, y0, x1, min(y1, im.height / k)))
    im.crop(box).save(os.path.join(F, name + '.png'), optimize=True)
    print(name, box[2]-box[0], 'x', box[3]-box[1])
