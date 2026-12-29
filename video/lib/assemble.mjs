// 합치기 — 동작(step)마다 조각 하나: 녹화 구간을 배속·자르기 → 멘트보다 짧으면 마지막 화면을 늘림 → 자막·설명 그림을 겹침.
// 조각은 입력 해시로 캐시한다(멘트·자막만 고치면 그 조각만 다시 만든다). 마지막에 이어 붙이고 소리 크기를 맞춘다.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { FPS, OUT } from './paths.mjs';
import { chunkSentence, pngFile, renderAll } from './overlay.mjs';
import { duration, voiceFile } from './tts.mjs';

export const LEAD = 0.25;   // 조각 시작 → 첫 문장
export const GAP = 0.32;    // 문장 사이
export const TAIL = 0.55;   // 마지막 문장 → 조각 끝

/** 멘트를 문장으로 나눈다 */
export function sentences(say) {
  if (!say) return [];
  return say.split(/(?<=[.?!])\s+/).map((s) => s.trim()).filter(Boolean);
}

/** 멘트 배치: 동작마다 음성 하나(호출 수를 줄임). 자막용 문장 시각은 글자 수 비율로 나눈다. 음성이 아직 없으면 글자 수로 어림 */
export function narration(step, dict) {
  if (!step.say) return { audio: [], list: [], end: 0 };
  const file = voiceFile(step.say, dict);
  const ready = fs.existsSync(file);
  const ss = sentences(step.say);
  const chars = (t) => t.replace(/\s/g, '').length;
  const total = ss.reduce((a, t) => a + chars(t), 0);
  const dur = ready ? duration(file) : total * 0.085;
  let t = LEAD;
  const list = ss.map((text) => { const d = (chars(text) / total) * dur; const o = { text, at: t, dur: d }; t += d; return o; });
  return { audio: [{ file, at: LEAD, ready, text: step.say }], list, end: LEAD + dur };
}

/** 녹화 구간 [t0,t1] 을 배속 구간으로 나눈 조각들 */
function pieces(t0, t1, ranges) {
  const rs = ranges.filter((r) => r.b > r.a).sort((x, y) => x.a - y.a);
  const out = [];
  let t = t0;
  for (const r of rs) {
    const a = Math.max(t0, r.a), b = Math.min(t1, r.b);
    if (b <= t) continue;
    if (a > t) out.push({ a: t, b: a, f: 1 });
    out.push({ a: Math.max(a, t), b, f: r.f });
    t = b;
  }
  if (t1 > t) out.push({ a: t, b: t1, f: 1 });
  return out.filter((p) => p.b - p.a > 1 / FPS && p.f !== 0);
}

/** 한 장면의 조각 계획 */
export function planScene(scene, timeline, dict) {
  const plans = [];
  scene.steps.forEach((step, i) => {
    const tl = timeline?.steps?.[i];
    if (tl?.skip) return;
    const nar = narration(step, dict);
    let src, vdur = 0, fast = [];
    if (step.card) {
      const facts = fs.existsSync(path.join(OUT, 'facts.json')) ? JSON.parse(fs.readFileSync(path.join(OUT, 'facts.json'), 'utf8')) : {};
      src = { kind: 'card', png: { t: 'card', html: typeof step.card === 'function' ? step.card(facts) : step.card } };
      vdur = step.min ?? 3;
    } else {
      if (!tl) throw new Error(`${scene.id} 녹화가 없거나 대본과 맞지 않습니다(동작 ${i}). record 를 다시 돌리세요`);
      const ps = pieces(tl.t0, tl.t1, tl.ranges);
      let o = 0;
      for (const p of ps) {
        const d = (p.b - p.a) / p.f;
        if (p.f > 1 && d > 0.4) fast.push({ s: o, e: o + d, f: p.f });
        o += d;
      }
      vdur = o;
      src = { kind: 'rec', file: timeline.file, t0: tl.t0, t1: tl.t1, pieces: ps };
    }
    const D = Math.ceil(Math.max(vdur, nar.end ? nar.end + TAIL : 0, 0.5) * FPS) / FPS;
    const ov = [];
    // 멘트 자막: 문장 안에서 글자 수에 비례해 카드를 나눈다
    const subs = [];
    for (const s of nar.list) {
      const cards = chunkSentence(s.text);
      const total = cards.reduce((a, c) => a + c.join('').length, 0);
      let t = s.at;
      cards.forEach((c, k) => {
        const len = (c.join('').length / total) * s.dur;
        const e = k === cards.length - 1 ? s.at + s.dur : t + len;
        ov.push({ png: { t: 'sub', lines: c }, s: t, e });
        subs.push({ s: t, e, text: c.join('\n') });
        t += len;
      });
    }
    if (step.cap) {
      const png = step.cap.key ? { t: 'key', text: step.cap.key } : { t: 'ba', before: step.cap.before, now: step.cap.now };
      const s = step.cap.at ?? 0.4, e = step.cap.until != null ? Math.min(D, step.cap.until) : D - 0.15;
      ov.push({ png, s, e });
    }
    if (i === 0 && scene.n != null && !step.card) ov.push({ png: { t: 'chap', n: String(scene.n), title: scene.title }, s: 0.2, e: Math.min(D, 4.2) });
    for (const f of fast) ov.push({ png: { t: 'fast', f: f.f }, s: f.s, e: f.e });
    plans.push({ scene: scene.id, i, D, src, nar, ov, subs, fade: step.card ? true : false });
  });
  return plans;
}

const r3 = (x) => Math.round(x * 1000) / 1000;

function segCmd(p, outV, outA) {
  const args = ['-y', '-loglevel', 'error'];
  const N = Math.round(p.D * FPS);
  let idx = 0;
  const f = [];
  if (p.src.kind === 'rec') {
    args.push('-ss', String(r3(p.src.t0)), '-t', String(r3(p.src.t1 - p.src.t0 + 0.05)), '-i', p.src.file);
    const ps = p.src.pieces;
    if (!ps.length) {
      f.push(`[0:v]trim=end_frame=1,setpts=PTS-STARTPTS[v0]`);
    } else if (ps.length === 1 && ps[0].f === 1) {
      f.push(`[0:v]setpts=PTS-STARTPTS[v0]`);
    } else {
      f.push(`[0:v]split=${ps.length}${ps.map((_, k) => `[s${k}]`).join('')}`);
      ps.forEach((q, k) => f.push(`[s${k}]trim=start=${r3(q.a - p.src.t0)}:end=${r3(q.b - p.src.t0)},setpts=(PTS-STARTPTS)/${q.f}[q${k}]`));
      f.push(`${ps.map((_, k) => `[q${k}]`).join('')}concat=n=${ps.length}:v=1:a=0[v0]`);
    }
    f.push(`[v0]fps=${FPS},tpad=stop_mode=clone:stop_duration=${r3(p.D + 1)}[b0]`);
  } else {
    args.push('-loop', '1', '-framerate', String(FPS), '-t', String(r3(p.D)), '-i', pngFile(p.src.png));
    f.push(`[0:v]fps=${FPS},format=yuv420p,fade=t=in:st=0:d=0.35,fade=t=out:st=${r3(p.D - 0.35)}:d=0.35[b0]`);
  }
  idx = 1;
  let last = 'b0';
  p.ov.forEach((o, k) => {
    args.push('-loop', '1', '-framerate', String(FPS), '-t', String(r3(p.D)), '-i', pngFile(o.png));
    f.push(`[${last}][${idx}:v]overlay=0:0:enable='between(t,${r3(o.s)},${r3(o.e)})'[o${k}]`);
    last = `o${k}`;
    idx++;
  });
  f.push(`[${last}]format=yuv420p[vout]`);
  const aIn = [];
  for (const s of p.nar.audio) {
    args.push('-i', s.file);
    aIn.push({ idx: idx++, at: s.at });
  }
  if (aIn.length) {
    aIn.forEach((a, k) => f.push(`[${a.idx}:a]aformat=sample_rates=48000:channel_layouts=mono,adelay=${Math.round(a.at * 1000)}:all=1[a${k}]`));
    f.push(`${aIn.map((_, k) => `[a${k}]`).join('')}amix=inputs=${aIn.length}:normalize=0:duration=longest,apad=whole_dur=${r3(N / FPS)},atrim=0:${r3(N / FPS)}[aout]`);
  } else {
    f.push(`anullsrc=r=48000:cl=mono,atrim=0:${r3(N / FPS)}[aout]`);
  }
  args.push('-filter_complex', f.join(';'),
    '-map', '[vout]', '-frames:v', String(N), '-r', String(FPS), '-c:v', 'libx264', '-preset', 'medium', '-tune', 'stillimage', '-crf', '15', '-pix_fmt', 'yuv420p', '-an', outV,
    '-map', '[aout]', '-c:a', 'pcm_s16le', '-ar', '48000', '-ac', '1', outA);
  return args;
}

function hashOf(p) {
  const recStat = p.src.kind === 'rec' ? fs.statSync(p.src.file).mtimeMs : 0;
  return crypto.createHash('sha1').update(JSON.stringify({ p: { ...p, subs: undefined }, recStat, v: 5 })).digest('hex').slice(0, 16);
}

const srtTime = (t) => {
  const ms = Math.round(t * 1000);
  const h = Math.floor(ms / 3600000), m = Math.floor((ms % 3600000) / 60000), s = Math.floor((ms % 60000) / 1000);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')},${String(ms % 1000).padStart(3, '0')}`;
};

/** 조각을 만들고(바뀐 것만) 이어 붙인다 */
export async function assemble(plans, outName, log = console.log) {
  const missing = plans.flatMap((p) => p.nar.audio.filter((s) => !s.ready).map((s) => s.text));
  if (missing.length) throw new Error(`음성이 없는 문장 ${missing.length}개 — 먼저 tts 를 돌리세요: ${missing[0]}`);
  await renderAll(plans.flatMap((p) => [...p.ov.map((o) => o.png), ...(p.src.kind === 'card' ? [p.src.png] : [])]), log);
  const segDir = path.join(OUT, 'seg');
  fs.mkdirSync(segDir, { recursive: true });
  const vlist = [], alist = [], srt = [];
  let t = 0, made = 0;
  for (const p of plans) {
    const h = hashOf(p);
    const v = path.join(segDir, `${p.scene}-${String(p.i).padStart(2, '0')}-${h}.mp4`), a = v.replace(/\.mp4$/, '.wav');
    if (!fs.existsSync(v) || !fs.existsSync(a)) {
      execFileSync('ffmpeg', segCmd(p, v, a), { stdio: ['ignore', 'inherit', 'inherit'] });
      made++;
      log(`  조각 ${p.scene}#${p.i} ${p.D.toFixed(1)}초`);
    }
    vlist.push(`file '${v}'`);
    alist.push(`file '${a}'`);
    for (const s of p.subs) srt.push({ s: t + s.s, e: t + s.e, text: s.text });
    t += Math.round(p.D * FPS) / FPS;
  }
  log(`조각 ${plans.length}개 (새로 만든 것 ${made}) · 길이 ${Math.floor(t / 60)}분 ${Math.round(t % 60)}초`);
  const fin = path.join(OUT, 'final');
  fs.mkdirSync(fin, { recursive: true });
  const vl = path.join(fin, `${outName}.v.txt`), al = path.join(fin, `${outName}.a.txt`), srtFile = path.join(fin, `${outName}.srt`);
  fs.writeFileSync(vl, vlist.join('\n'));
  fs.writeFileSync(al, alist.join('\n'));
  fs.writeFileSync(srtFile, srt.map((x, k) => `${k + 1}\n${srtTime(x.s)} --> ${srtTime(x.e)}\n${x.text}\n`).join('\n'));
  const out = path.join(fin, `${outName}.mp4`);
  // 자막은 화면에 이미 그려져 있다. .srt 는 업로드용으로 따로 둔다
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', vl, '-f', 'concat', '-safe', '0', '-i', al,
    '-map', '0:v', '-map', '1:a', '-c:v', 'copy', '-af', 'loudnorm=I=-16:TP=-1.5:LRA=11', '-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-ac', '2',
    '-movflags', '+faststart', out], { stdio: ['ignore', 'inherit', 'inherit'] });
  return { out, srt: srtFile, seconds: t };
}
