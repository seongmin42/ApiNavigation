#!/usr/bin/env node
// 시연 영상 만들기.
//   node build.mjs tts                    멘트 음성 만들기(바뀐 동작만, 동작마다 음성 하나)
//   node build.mjs record [s1 s4 ...]     장면 녹화(실제 앱 조작, 상태가 바뀜). 생략하면 전체
//   node build.mjs assemble [s4 ...]      합치기. 장면을 주면 그 장면만 미리보기(preview-<장면>.mp4)
//   node build.mjs all                    tts → record → assemble
//   node build.mjs plan                   장면별 예상 길이
// 멘트·자막만 고쳤으면 tts → assemble 만 다시 돌리면 된다(다시 녹화하지 않음).
import fs from 'node:fs';
import path from 'node:path';
import scenes, { PRONOUNCE } from './scenes.mjs';
import { OUT } from './lib/paths.mjs';
import { synthAll } from './lib/tts.mjs';
import { assemble, narration, planScene, TAIL } from './lib/assemble.mjs';
import { Recorder, helpers, openBrowser, writeTimeline } from './lib/recorder.mjs';

const [cmd = 'plan', ...rest] = process.argv.slice(2);
const pick = (ids) => (ids.length ? scenes.filter((s) => ids.includes(s.id)) : scenes);
const tlFile = (id) => path.join(OUT, 'rec', `${id}.json`);
const readTl = (id) => (fs.existsSync(tlFile(id)) ? JSON.parse(fs.readFileSync(tlFile(id), 'utf8')) : null);

async function tts() {
  await synthAll(scenes.flatMap((s) => s.steps.map((st) => st.say).filter(Boolean)), PRONOUNCE);
}

async function record(ids) {
  const { browser, ctx, page } = await openBrowser();
  const state = { ids };
  try {
    for (const scene of pick(ids)) {
      console.log(`● ${scene.id} ${scene.title}`);
      const off = helpers(page, { now: () => 0 }, [], state);
      if (scene.setup) await scene.setup(off);
      const file = path.join(OUT, 'rec', `${scene.id}.mp4`);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const rec = new Recorder(ctx, page, file);
      await rec.start();
      const steps = [];
      for (const [i, step] of scene.steps.entries()) {
        if (step.card) { steps.push({ t0: rec.now(), t1: rec.now(), ranges: [], card: true }); continue; }
        const ranges = [];
        const h = helpers(page, rec, ranges, state);
        const t0 = rec.now();
        state.skipStep = false;
        try {
          if (step.act) await step.act(h);
        } catch (e) {
          console.error(`  ✗ ${scene.id}#${i}: ${e.message}`);
          await page.screenshot({ path: path.join(OUT, 'rec', `${scene.id}-${i}-error.png`) }).catch(() => {});
          if (!step.optional) { await rec.stop(); throw e; }
        }
        if (state.skipStep) { steps.push({ t0, t1: rec.now(), ranges, skip: true }); console.log(`  ${i} (뺌)`); continue; }
        // 멘트가 끝날 때까지 화면을 그대로 둔다(배속 구간은 줄어든 길이로 계산)
        const need = Math.max(narration(step, PRONOUNCE).end + TAIL, 0) + (step.hold ?? 0.6);
        const scaled = () => (rec.now() - t0) - ranges.reduce((a, r) => a + (r.b - r.a) * (r.f === 0 ? 1 : 1 - 1 / r.f), 0);
        const left = need - scaled();
        if (left > 0) await h.wait(left * 1000);
        steps.push({ t0, t1: rec.now(), ranges });
        console.log(`  ${i} ${(rec.now() - t0).toFixed(1)}초 ${step.say ? step.say.slice(0, 30) : ''}`);
      }
      await rec.stop();
      writeTimeline(tlFile(scene.id), { scene: scene.id, file, steps });
      if (scene.teardown) await scene.teardown(off);
    }
  } finally {
    await browser.close();
  }
}

async function build(ids) {
  const list = pick(ids);
  const plans = list.flatMap((s) => planScene(s, readTl(s.id), PRONOUNCE));
  const name = ids.length ? `preview-${ids.join('-')}` : 'ApiNavigation-시연';
  const r = await assemble(plans, name);
  console.log(`완성: ${r.out}\n자막: ${r.srt}`);
}

function plan() {
  let total = 0;
  for (const s of scenes) {
    const narr = s.steps.reduce((a, st) => a + narration(st, PRONOUNCE).end + (st.say ? TAIL : 0), 0);
    total += narr;
    console.log(`${s.id.padEnd(4)} ${s.title.padEnd(14)} 멘트 ${narr.toFixed(0).padStart(4)}초 · 동작 ${s.steps.length}`);
  }
  console.log(`멘트 합계 ${Math.floor(total / 60)}분 ${Math.round(total % 60)}초 (화면 동작이 더 길면 늘어남)`);
}

if (cmd === 'tts') await tts();
else if (cmd === 'record') await record(rest);
else if (cmd === 'assemble') await build(rest);
else if (cmd === 'all') { await tts(); await record([]); await build([]); }
else plan();
