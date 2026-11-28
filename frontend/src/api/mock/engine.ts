/**
 * 목업용 판단 엔진 시뮬레이터 (Mock 어댑터)
 *
 * 2단계 백엔드의 RoutingService + DecisionEngine 어댑터가 하는 일을 브라우저에서 흉내낸다.
 *  1) 마스킹(외부 전송 엔진이면 강제)
 *  2) 1차: tag 선택 질문 → systemone 호출
 *  3) 2차: 선택된 tag 안의 operation 선택 질문 → systemone 호출
 *  4) 임계값/모호성 판정 → auto | handoff | none
 *
 * 확률 산출은 키워드 점수 기반(결정적)이다. 실제 엔진은 x-routing-hint 텍스트를 보고 판단한다.
 * - single: 옵션 간 softmax (합 = 1, "해당 없음" 포함)
 * - multi : 옵션별 독립 확률(sigmoid). systemone 다중 선택 질문의 의미를 따른다.
 */
import type {
  CatalogResponse,
  Engine,
  OperationRef,
  Profile,
  RouteResult,
  Settings,
  StageCandidate,
  StageResult,
} from '../types';
import keywords from '../../mocks/data/_mock-engine-keywords.json';

const KW = keywords as Record<string, string[]>;
const NONE_ID = '__none__';

function hash(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) / 4294967295;
}
const jitter = (text: string, id: string, amp = 0.25) => (hash(text + '|' + id) - 0.5) * 2 * amp;
const sigmoid = (x: number) => 1 / (1 + Math.exp(-x));
const r3 = (x: number) => Math.round(x * 1000) / 1000;

function opScore(opId: string, text: string): number {
  const t = text.replace(/\s+/g, ' ');
  return (KW[opId] ?? []).reduce((acc, k) => (t.includes(k) ? acc + 1 + 0.15 * k.length : acc), 0);
}

export function applyMasking(text: string, settings: Settings) {
  let masked = text;
  const maskedFields: { rule: string; count: number }[] = [];
  for (const rule of settings.masking.rules) {
    if (!rule.enabled) continue;
    const re = new RegExp(rule.pattern, 'g');
    const n = (masked.match(re) ?? []).length;
    if (n) {
      masked = masked.replace(re, rule.replacement);
      maskedFields.push({ rule: rule.name, count: n });
    }
  }
  return { masked, maskedFields };
}

function systemonePayload(prompt: string, text: string, options: { id: string; label: string; description: string }[], multi: boolean, fewShot: number) {
  return {
    method: 'POST',
    url: '/v1/systemone',
    body: {
      state: { type: 'text', text },
      question: {
        type: 'choice',
        prompt,
        multiple: multi,
        options: [...options, { id: NONE_ID, label: '해당 없음', description: '위 선택지 중 적합한 것이 없음' }],
      },
      ...(fewShot ? { examples: `few-shot ${fewShot}건 (피드백 라벨에서 자동 선택)` } : {}),
    },
  };
}

interface Option {
  id: string;
  label: string;
  sublabel: string;
  description: string;
  score: number;
}

function decide(text: string, opts: Option[], multi: boolean, scale: number, noneBias: number) {
  const maxScore = Math.max(0, ...opts.map((o) => o.score));
  if (multi) {
    const cands = opts.map((o) => ({ ...o, p: r3(sigmoid(scale * o.score - 2.4 + jitter(text, o.id, 0.35))) }));
    const noneP = r3(sigmoid(noneBias - 2.2 * maxScore + jitter(text, NONE_ID, 0.2)));
    return { cands, noneP };
  }
  const logits = opts.map((o) => scale * o.score + jitter(text, o.id));
  // 어떤 선택지에도 근거가 없으면 '해당 없음' 쪽으로 강하게 기운다
  const noneLogit = noneBias + (maxScore === 0 ? 2.6 : 0) + jitter(text, NONE_ID);
  const exps = logits.map((l) => Math.exp(l));
  const ne = Math.exp(noneLogit);
  const Z = exps.reduce((a, b) => a + b, 0) + ne;
  return { cands: opts.map((o, i) => ({ ...o, p: r3(exps[i] / Z) })), noneP: r3(ne / Z) };
}

export function simulateRoute(args: {
  input: string;
  profile: Profile;
  engine: Engine;
  catalog: CatalogResponse;
  settings: Settings;
}): RouteResult {
  const { input, profile, engine, catalog, settings } = args;
  const t0 = performance.now();
  const multi = profile.selection === 'multi';

  const mustMask = engine.sendsDataExternally || settings.masking.applyTo === 'all' || profile.masking;
  const { masked, maskedFields } = mustMask ? applyMasking(input, settings) : { masked: input, maskedFields: [] };
  const text = masked;

  const opById = new Map(catalog.operations.map((o) => [o.id, o]));
  const refOf = (id: string): OperationRef => {
    const o = opById.get(id)!;
    return { id: o.id, serviceId: o.serviceId, method: o.method, path: o.path, summary: o.summary };
  };
  const services = catalog.services.filter((s) => profile.scope.serviceIds.includes(s.id));

  // ── 1차: tag ──
  const tagOpts: Option[] = services.flatMap((s) =>
    (profile.scope.tagMode === 'domain' ? s.domainTags : s.tags).map((t) => {
      const scores = t.operationIds.map((id) => opScore(id, text)).sort((a, b) => b - a);
      const score = (scores[0] ?? 0) + 0.3 * scores.slice(1).reduce((a, b) => a + b, 0);
      return { id: t.id, label: t.name, sublabel: s.displayName, description: t.description, score };
    }),
  );
  const s1 = decide(text, tagOpts, multi, 2.2, 1.2);
  const s1Sorted = [...s1.cands].sort((a, b) => b.p - a.p);
  const tagThr = profile.thresholds.tag;
  let chosenTags = multi
    ? s1Sorted.filter((c) => c.p >= tagThr).slice(0, profile.maxSelections)
    : s1Sorted[0] && s1Sorted[0].p >= tagThr && s1Sorted[0].p > s1.noneP
      ? [s1Sorted[0]]
      : [];
  const tagBelow = chosenTags.length === 0;
  // 임계값 미달이어도 진단용으로 상위 tag 의 2차 확률은 보여준다
  const stage2Tags = tagBelow ? s1Sorted.slice(0, multi ? 2 : 1) : chosenTags;
  if (tagBelow && s1.noneP >= tagThr) chosenTags = [];

  const stage1: StageResult = {
    stage: 'tag',
    question: profile.questions.tag,
    selection: profile.selection,
    threshold: tagThr,
    candidates: s1Sorted.slice(0, 8).map<StageCandidate>((c) => ({ id: c.id, label: c.label, sublabel: c.sublabel, p: c.p, selected: chosenTags.some((t) => t.id === c.id) })),
    none: { p: s1.noneP, selected: tagBelow && s1.noneP >= tagThr },
    latencyMs: 0,
  };

  // ── 2차: operation ──
  const tagNodes = services.flatMap((s) => (profile.scope.tagMode === 'domain' ? s.domainTags : s.tags));
  const opIds = stage2Tags.flatMap((t) => tagNodes.find((n) => n.id === t.id)?.operationIds ?? []);
  const opOpts: Option[] = opIds.map((id) => {
    const o = opById.get(id)!;
    return { id, label: o.summary, sublabel: `${o.method} ${o.path}`, description: '', score: opScore(id, text) };
  });
  const s2 = decide(text, opOpts, multi, 2.4, 0.6);
  const s2Sorted = [...s2.cands].sort((a, b) => b.p - a.p);
  const opThr = profile.thresholds.operation;
  const chosenOps = tagBelow ? [] : multi ? s2Sorted.filter((c) => c.p >= opThr).slice(0, profile.maxSelections) : s2Sorted[0] && s2Sorted[0].p >= opThr ? [s2Sorted[0]] : [];

  const stage2: StageResult = {
    stage: 'operation',
    question: profile.questions.operation,
    selection: profile.selection,
    threshold: opThr,
    candidates: s2Sorted.slice(0, 8).map((c) => ({ id: c.id, label: c.label, sublabel: c.sublabel, p: c.p, selected: chosenOps.some((x) => x.id === c.id) })),
    none: { p: s2.noneP, selected: !tagBelow && chosenOps.length === 0 && s2.noneP >= opThr },
    latencyMs: 0,
  };

  // ── 모호성 ──
  const gapCheck = (arr: { id: string; p: number }[]): RouteResult['ambiguity'] => {
    if (arr.length < 2) return null;
    const [a, b] = arr;
    return a.p > 0.25 && b.p > 0.25 && a.p - b.p < profile.thresholds.ambiguityGap ? { a: a.id, b: b.id, gap: r3(a.p - b.p) } : null;
  };
  const ambiguity: RouteResult['ambiguity'] = multi ? null : (gapCheck(s1Sorted) ?? gapCheck(s2Sorted));

  // ── 판정 ──
  let outcome: RouteResult['decision']['outcome'];
  let reason: string;
  if (stage1.none.selected || stage2.none.selected) {
    outcome = 'none';
    reason = `"해당 없음" 확률 ${(Math.max(stage1.none.p, stage2.none.p) * 100).toFixed(0)}% — API 와 무관한 입력으로 판정`;
  } else if (ambiguity) {
    outcome = 'handoff';
    reason = `상위 두 후보 확률 차이 ${(ambiguity.gap * 100).toFixed(0)}%p < 모호성 기준 ${(profile.thresholds.ambiguityGap * 100).toFixed(0)}%p`;
  } else if (tagBelow) {
    outcome = 'handoff';
    reason = `1차(tag) 최고 확률 ${((s1Sorted[0]?.p ?? 0) * 100).toFixed(0)}% < 임계값 ${(tagThr * 100).toFixed(0)}%`;
  } else if (chosenOps.length === 0) {
    outcome = 'handoff';
    reason = `2차(operation) 최고 확률 ${((s2Sorted[0]?.p ?? 0) * 100).toFixed(0)}% < 임계값 ${(opThr * 100).toFixed(0)}%`;
  } else {
    outcome = 'auto';
    reason = multi ? `임계값 ${(opThr * 100).toFixed(0)}% 이상 operation ${chosenOps.length}개 선택` : `최고 확률 ${(chosenOps[0].p * 100).toFixed(0)}% ≥ 임계값 ${(opThr * 100).toFixed(0)}%`;
  }

  const lat = engine.p50LatencyMs;
  stage1.latencyMs = Math.round(lat * (0.85 + hash(text) * 0.4));
  stage2.latencyMs = Math.round(lat * (0.8 + hash(text + 'x') * 0.4));
  const selected = outcome === 'auto' ? chosenOps.map((c) => refOf(c.id)) : [];

  const actions = profile.actions
    .filter((a) => a.on === 'always' || (a.on === 'auto' && outcome === 'auto') || (a.on === 'handoff' && outcome !== 'auto'))
    .map((a) => ({
      type: a.type,
      label: a.label,
      status: 'queued' as const,
      detail:
        a.type === 'mcp-expose'
          ? `MCP 도구 ${selected.length}개 노출: ${selected.map((s) => s.id.split('.')[1]).join(', ')} (전체 ${catalog.operations.length}개 중)`
          : a.type === 'handoff' || (a.type === 'ticket' && outcome !== 'auto')
            ? `이관 큐 등록 (${a.config.queue ?? a.config.mode ?? '기본'})`
            : Object.entries(a.config).map(([k, v]) => `${k}=${v}`).join(', '),
    }));

  const fewShot = profile.fewShot.enabled ? profile.fewShot.count : 0;
  const probs = (arr: { id: string; p: number }[], noneP: number) => Object.fromEntries([...arr.map((c) => [c.id, c.p]), [NONE_ID, noneP]]);

  return {
    id: `rt-${Math.floor(hash(text + Date.now()) * 1e9).toString(36)}`,
    profileId: profile.id,
    engineId: engine.id,
    createdAt: new Date().toISOString(),
    input: { raw: input, masked, maskedFields },
    sentExternally: engine.sendsDataExternally,
    stages: [stage1, stage2],
    decision: { outcome, reason, selected },
    ambiguity,
    latencyMs: stage1.latencyMs + stage2.latencyMs + Math.round(performance.now() - t0) + 6,
    engineCalls: [
      {
        stage: 'tag',
        engineId: engine.id,
        request: systemonePayload(profile.questions.tag, text, tagOpts.map((o) => ({ id: o.id, label: `${o.sublabel} · ${o.label}`, description: o.description })), multi, fewShot),
        response: { type: 'choice', probabilities: probs(s1.cands, s1.noneP), answer: stage1.none.selected ? [NONE_ID] : chosenTags.map((t) => t.id) },
      },
      {
        stage: 'operation',
        engineId: engine.id,
        request: systemonePayload(profile.questions.operation, text, opOpts.map((o) => ({ id: o.id, label: o.label, description: '(x-routing-hint.purpose + useWhen + notFor)' })), multi, fewShot),
        response: { type: 'choice', probabilities: probs(s2.cands, s2.noneP), answer: chosenOps.map((c) => c.id) },
      },
    ],
    actions,
  };
}
