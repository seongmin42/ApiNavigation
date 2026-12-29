// 앱 밖 화면(코드 편집기·터미널·PDF 보기)을 로컬 HTML 로 만든다. 녹화 브라우저가 file:// 로 연다.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { OUT, ROOT } from './paths.mjs';

const DIR = path.join(OUT, 'pages');
const font = (p) => pathToFileURL(path.join(ROOT, 'frontend/node_modules/@fontsource', p)).href;
const HEAD = `<!doctype html><meta charset="utf-8">
<link rel="stylesheet" href="${font('ibm-plex-mono/400.css')}"><link rel="stylesheet" href="${font('ibm-plex-mono/600.css')}">
<link rel="stylesheet" href="${font('ibm-plex-sans-kr/400.css')}"><link rel="stylesheet" href="${font('ibm-plex-sans-kr/600.css')}">`;
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function write(name, html) {
  fs.mkdirSync(DIR, { recursive: true });
  const f = path.join(DIR, name);
  fs.writeFileSync(f, html);
  return pathToFileURL(f).href;
}

/** git diff 를 편집기처럼 보여 준다 */
export function codePage({ title, commit, message, diff }) {
  const rows = [];
  let oldN = 0, newN = 0;
  for (const line of diff.split('\n')) {
    if (/^(diff --git|index |--- |\+\+\+ )/.test(line)) continue;
    const m = line.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)/);
    if (m) { oldN = +m[1]; newN = +m[2]; rows.push(`<tr class="hunk"><td></td><td></td><td>${esc(line)}</td></tr>`); continue; }
    if (line.startsWith('+')) rows.push(`<tr class="add"><td></td><td>${newN++}</td><td>${esc(line.slice(1)) || ' '}</td></tr>`);
    else if (line.startsWith('-')) rows.push(`<tr class="del"><td>${oldN++}</td><td></td><td>${esc(line.slice(1)) || ' '}</td></tr>`);
    else if (line) rows.push(`<tr><td>${oldN++}</td><td>${newN++}</td><td>${esc(line.slice(1)) || ' '}</td></tr>`);
  }
  return write('code.html', `${HEAD}<title>${esc(title)}</title><style>
    body { margin: 0; background: #1e1f22; color: #d4d4d4; font-family: 'IBM Plex Mono', monospace; height: 100vh; display: flex; flex-direction: column; }
    .bar { background: #2b2d30; padding: 12px 22px; display: flex; gap: 14px; align-items: center; font-size: 14px; color: #9da0a6; border-bottom: 1px solid #111; }
    .tab { background: #1e1f22; color: #e6e6e6; padding: 8px 16px; border-radius: 6px 6px 0 0; margin-bottom: -13px; border-top: 2px solid #3c8cdc; }
    .commit { padding: 16px 26px; font-family: 'IBM Plex Sans KR', sans-serif; font-size: 18px; color: #e6e6e6; border-bottom: 1px solid #333; }
    .commit code { color: #e2b86b; font-family: 'IBM Plex Mono'; margin-right: 10px; }
    table { border-collapse: collapse; font-size: 17px; line-height: 1.75; margin: 14px 0; width: 100%; }
    td { padding: 0 14px; white-space: pre; }
    td:nth-child(1), td:nth-child(2) { color: #6b6e75; text-align: right; width: 34px; user-select: none; }
    tr.add { background: rgba(80, 160, 90, .22); } tr.add td:nth-child(3) { color: #b5e8b0; }
    tr.del { background: rgba(200, 80, 80, .22); } tr.del td:nth-child(3) { color: #f2b0b0; text-decoration: line-through; text-decoration-color: rgba(242,176,176,.5); }
    tr.hunk td { color: #6ba4d9; padding-top: 6px; padding-bottom: 6px; }
  </style><div class="bar"><span class="tab">${esc(title)}</span></div>
  <div class="commit"><code>${esc(commit)}</code>${esc(message)}</div>
  <table>${rows.join('')}</table>`);
}

/** 터미널: 명령을 타이핑하고 Enter 를 누르면 대본이 실제 출력으로 채운다 */
export function terminalPage({ cwd }) {
  return write('terminal.html', `${HEAD}<title>터미널</title><style>
    body { margin: 0; background: #16171a; color: #e6e6e6; font-family: 'IBM Plex Mono', monospace; font-size: 20px; height: 100vh; }
    .bar { background: #2b2d30; height: 40px; display: flex; align-items: center; gap: 8px; padding: 0 16px; }
    .bar i { width: 13px; height: 13px; border-radius: 50%; background: #555; } .bar i:nth-child(1) { background: #ec6a5e; } .bar i:nth-child(2) { background: #f4bf4f; } .bar i:nth-child(3) { background: #61c554; }
    .bar span { margin-left: 14px; color: #9da0a6; font-size: 14px; font-family: 'IBM Plex Sans KR'; }
    main { padding: 26px 30px; line-height: 1.7; }
    .p { color: #7fd17f; } .cwd { color: #6ba4d9; }
    input { background: transparent; border: 0; outline: 0; color: #e6e6e6; font: inherit; width: 70%; caret-color: #e6e6e6; }
    pre { margin: 6px 0 0; font: inherit; white-space: pre-wrap; color: #cfcfcf; }
    .hl { color: #e2b86b; }
  </style><div class="bar"><i></i><i></i><i></i><span>${esc(cwd)}</span></div>
  <main><div><span class="p">dev@laptop</span> <span class="cwd">${esc(path.basename(cwd))}</span> $ <input id="cmd" autofocus spellcheck="false"></div><pre id="out"></pre></main>`);
}

/** PDF 첫 쪽 그림을 뷰어처럼 보여 준다 */
export function pdfPage({ name, png }) {
  return write('pdf.html', `${HEAD}<title>${esc(name)}</title><style>
    body { margin: 0; background: #525659; height: 100vh; overflow: hidden; font-family: 'IBM Plex Sans KR'; }
    .bar { background: #323639; color: #f1f1f1; height: 48px; display: flex; align-items: center; padding: 0 22px; font-size: 15px; gap: 16px; }
    .bar b { font-weight: 600; } .bar span { color: #bdbdbd; margin-left: auto; }
    .page { margin: 24px auto; width: 640px; box-shadow: 0 6px 26px rgba(0,0,0,.45); background: #fff; }
    .page img { width: 100%; display: block; }
  </style><div class="bar"><b>${esc(name)}</b><span>1 / 여러 쪽</span></div><div class="page"><img src="${pathToFileURL(png).href}"></div>`);
}
