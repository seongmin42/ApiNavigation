# 녹화 확인용: 영상에서 여러 시점 프레임을 뽑아 한 장으로
import sys, subprocess, os
from PIL import Image
src, out, *ts = sys.argv[1:]
ims = []
for t in ts:
    f = f'/tmp/_g_{t}.png'
    subprocess.run(['ffmpeg', '-loglevel', 'error', '-y', '-ss', t, '-i', src, '-frames:v', '1', f], check=True)
    if os.path.exists(f): ims.append(Image.open(f).resize((960, 540)))
cols = 2; rows = (len(ims) + 1) // 2
W = Image.new('RGB', (960 * cols, 540 * rows), 'white')
for i, im in enumerate(ims): W.paste(im, ((i % cols) * 960, (i // cols) * 540))
W.save(out)
