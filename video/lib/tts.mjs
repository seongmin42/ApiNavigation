// Gemini TTS — 문장 하나 = 음성 파일 하나. 문장 내용(읽기용 변환 후)·목소리·말투로 해시를 만들어 캐시한다.
// 멘트를 고치면 바뀐 문장만 다시 만든다. 키는 루트 .env 의 GOOGLE_GEMINI_KEY — 출력하지 않는다.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { ROOT, OUT } from './paths.mjs';

export const VOICE = {
  // pro-preview-tts 는 하루 50회 한도라 flash 로 만든다(같은 Charon 목소리·같은 말투 지시). TTS_MODEL 로 바꿀 수 있다
  model: process.env.TTS_MODEL || 'gemini-2.5-flash-preview-tts',
  voice: 'Charon',
  // 사용자가 고른 빠르기(fast1)
  style: 'Say in a confident, trustworthy presenter tone, at a brisk and slightly fast pace: ',
};

const DIR = path.join(OUT, 'tts');

function apiKey() {
  const env = fs.readFileSync(path.join(ROOT, '.env'), 'utf8');
  const m = env.match(/^\s*GOOGLE_GEMINI_KEY\s*=\s*"?([^"\n]+)"?\s*$/m);
  if (!m) throw new Error('.env 에 GOOGLE_GEMINI_KEY 가 없습니다');
  return m[1].trim();
}

/** 읽기용 변환(자막에는 원문). 사전은 scenes.mjs 의 PRONOUNCE. */
export function spoken(text, dict) {
  let s = text;
  for (const [k, v] of Object.entries(dict)) s = s.split(k).join(v);
  return s;
}

export function ttsFile(text, dict) {
  const t = spoken(text, dict);
  const h = crypto.createHash('sha1').update([VOICE.model, VOICE.voice, VOICE.style, t].join('|')).digest('hex').slice(0, 16);
  return path.join(DIR, `${h}.wav`);
}

/** 말 빠르기: 받은 음성을 이 배속으로 늘인다(음높이 유지, ffmpeg atempo). 사용자 요청으로 0.9 */
export const TEMPO = 0.9;

/** 영상에 쓰는 음성 파일(배속 적용본). 원본은 ttsFile — 배속만 바꾸면 API 를 다시 부르지 않는다 */
export function voiceFile(text, dict) {
  const f = ttsFile(text, dict);
  return TEMPO === 1 ? f : f.replace(/\.wav$/, `.t${Math.round(TEMPO * 100)}.wav`);
}

function applyTempo(text, dict) {
  const src = ttsFile(text, dict), dst = voiceFile(text, dict);
  if (dst !== src && !fs.existsSync(dst)) execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', src, '-af', `atempo=${TEMPO}`, '-ar', '48000', '-ac', '1', dst]);
  return dst;
}

export function duration(file) {
  return Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file]).toString().trim());
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function call(text, key) {
  const body = {
    contents: [{ parts: [{ text: VOICE.style + text }] }],
    generationConfig: { responseModalities: ['AUDIO'], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: VOICE.voice } } } },
  };
  for (let attempt = 0; ; attempt++) {
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${VOICE.model}:generateContent`, {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-goog-api-key': key }, body: JSON.stringify(body),
    });
    if (r.ok) {
      const j = await r.json();
      const part = j.candidates?.[0]?.content?.parts?.find((p) => p.inlineData);
      if (part) return Buffer.from(part.inlineData.data, 'base64');
      if (attempt >= 4) throw new Error('TTS 응답에 음성이 없습니다');
    } else if (![429, 500, 502, 503, 504].includes(r.status) || attempt >= 6) {
      throw new Error(`TTS ${r.status}: ${(await r.text()).slice(0, 200)}`);
    } else {
      console.log(`  (TTS ${r.status}, ${attempt + 1}번째 재시도)`);
    }
    await sleep(Math.min(60000, 4000 * 2 ** attempt));
  }
}

function wav(pcm, rate = 24000) {
  const h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + pcm.length, 4); h.write('WAVE', 8); h.write('fmt ', 12);
  h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(rate, 24);
  h.writeUInt32LE(rate * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([h, pcm]);
}

/** 문장 음성을 만들고(없을 때만) 앞뒤 무음을 잘라 48kHz 모노 wav 로 둔다. */
export async function synth(text, dict, key = apiKey()) {
  const file = ttsFile(text, dict);
  if (fs.existsSync(file)) return applyTempo(text, dict);
  fs.mkdirSync(DIR, { recursive: true });
  const data = await call(spoken(text, dict), key);
  const raw = file.replace(/\.wav$/, '.raw.wav');
  fs.writeFileSync(raw, data.subarray(0, 4).toString() === 'RIFF' ? data : wav(data));
  const trim = 'silenceremove=start_periods=1:start_threshold=-50dB:start_silence=0.05';
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', raw, '-af', `${trim},areverse,${trim},areverse`, '-ar', '48000', '-ac', '1', file]);
  fs.unlinkSync(raw);
  return applyTempo(text, dict);
}

/** 여러 문장을 동시에(기본 5개) 만든다. */
export async function synthAll(texts, dict, log = console.log) {
  const key = apiKey();
  const todo = [...new Set(texts)].filter((t) => !fs.existsSync(voiceFile(t, dict)));
  log(`음성: 전체 ${new Set(texts).size}개, 새로 만들거나 배속을 입힐 것 ${todo.length}`);
  let i = 0, done = 0;
  const worker = async () => {
    while (i < todo.length) {
      const t = todo[i++];
      await synth(t, dict, key);
      log(`  [${++done}/${todo.length}] ${t.slice(0, 40)}`);
    }
  };
  const conc = Number(process.env.TTS_CONC ?? 5);
  await Promise.all(Array.from({ length: conc }, worker));
}
