"""멘트 음성의 음높이(중앙값)를 재서 튀는 것을 표시한다. 입력: 장면#동작<TAB>wav<TAB>멘트 (node tools-voices.mjs 출력)
사용: node tools-voices.mjs > /tmp/v.tsv && python3 tools-pitch.py /tmp/v.tsv"""
import sys, wave, numpy as np
rows=[l.rstrip('\n').split('\t') for l in open(sys.argv[1])]
out=[]
for sid,f,txt in rows:
    w=wave.open(f); sr=w.getframerate(); x=np.frombuffer(w.readframes(w.getnframes()),dtype=np.int16).astype(float)/32768
    fl=int(0.04*sr); hop=int(0.01*sr); f0=[]
    for i in range(0,len(x)-fl,hop):
        fr=x[i:i+fl]
        if np.sqrt(np.mean(fr**2))<0.03: continue
        fr=fr-fr.mean(); ac=np.correlate(fr,fr,'full')[fl-1:]
        lo,hi=int(sr/400),int(sr/60)
        k=lo+np.argmax(ac[lo:hi])
        if ac[k]>0.4*ac[0]: f0.append(sr/k)
    out.append((sid,np.median(f0) if f0 else 0,txt))
med=np.median([o[1] for o in out])
for sid,p,txt in out: print(f"{sid:6} {p:6.1f}Hz {'  <== HIGH' if p>med*1.25 else ''} {txt}")
print('median',round(med,1))
