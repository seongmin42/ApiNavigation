/**
 * 목업: 신규 개발 수요. 라우터가 못 찾은 가상 질문과, 그 질문을 묶은 정리 결과(실제로는 LLM 1회).
 * 묶음 건수·결과 분포는 아래 질문 목록에서 센다(백엔드와 같은 규칙).
 */
import type { DemandCluster, DemandKind, DemandOverview, DemandQuestion, DemandReport, OperationRef } from '../types';

type Seed = { c: string; p: string; o: 'none' | 'handoff'; t: string; tag: string };
const Q: Seed[] = [
  { c: 'd1', p: 'voc', o: 'none', t: '주문한 물건이 늦어질 것 같으면 미리 알려줄 수 있나요?', tag: '배송' },
  { c: 'd1', p: 'voc', o: 'none', t: '배송 지연되면 문자로 알림 받고 싶어요', tag: '배송' },
  { c: 'd1', p: 'agent-tools', o: 'none', t: '오늘 출고 예정인데 늦어지는 주문 찾아줘', tag: '배송' },
  { c: 'd1', p: 'voc', o: 'handoff', t: '도착 예정일이 바뀌면 어디서 확인하나요', tag: '배송' },
  { c: 'd1', p: 'agent-tools', o: 'none', t: '배송 지연 위험이 있는 주문 목록 보여줘', tag: '배송' },
  { c: 'd1', p: 'voc', o: 'handoff', t: '택배가 이틀째 그대로인데 지연 사유를 알 수 있나요', tag: '배송' },
  { c: 'd1', p: 'cr-impact', o: 'none', t: '[CR-2026-077] 배송 지연 예상 시 고객에게 사전 안내하는 기능 추가', tag: '배송' },
  { c: 'd2', p: 'voc', o: 'none', t: '지난달 법인카드 사용 내역을 보고 싶어요', tag: '정산 집계' },
  { c: 'd2', p: 'agent-tools', o: 'none', t: '이번 달 법인카드 미정산 건 알려줘', tag: '정산 집계' },
  { c: 'd2', p: 'voc', o: 'handoff', t: '카드로 쓴 출장비를 정산 내역이랑 맞춰볼 수 있나요', tag: '정산 집계' },
  { c: 'd2', p: 'if-mapping', o: 'none', t: 'IF-FN-220 (카드사 → 정산) 법인카드 승인 내역 수신. 필드: 카드번호, 승인일, 금액, 가맹점', tag: '정산 집계' },
  { c: 'd2', p: 'voc', o: 'none', t: '법인카드 한도가 얼마 남았는지 확인하고 싶어요', tag: '지급' },
  { c: 'd3', p: 'voc', o: 'none', t: '내일 오후 회의실 예약하고 싶어요', tag: '대여·반납' },
  { c: 'd3', p: 'agent-tools', o: 'none', t: '3층 회의실 빈 시간 찾아서 예약해줘', tag: '대여·반납' },
  { c: 'd3', p: 'voc', o: 'handoff', t: '빔프로젝터 있는 회의실을 빌리려면 어떻게 하나요', tag: '대여·반납' },
  { c: 'd3', p: 'voc', o: 'none', t: '회의실 예약을 취소하고 싶어요', tag: '대여·반납' },
  { c: 'd4', p: 'cr-impact', o: 'none', t: '[CR-2026-081] 세금계산서 발행 실패 시 담당자에게 재발행 요청 알림', tag: '세금계산서' },
  { c: 'd4', p: 'voc', o: 'handoff', t: '세금계산서가 안 나갔다는데 왜 그런지 알 수 있나요', tag: '세금계산서' },
  { c: 'd4', p: 'agent-tools', o: 'none', t: '발행 실패한 세금계산서 목록 줘', tag: '세금계산서' },
  { c: 'd5', p: 'voc', o: 'handoff', t: '올해 연차 며칠 남았어요?', tag: '근태·휴가' },
  { c: 'd5', p: 'agent-tools', o: 'handoff', t: '내 남은 휴가 일수 알려줘', tag: '근태·휴가' },
  { c: 'd5', p: 'voc', o: 'handoff', t: '휴가를 얼마나 더 쓸 수 있는지 궁금해요', tag: '근태·휴가' },
  { c: 'd6', p: 'voc', o: 'handoff', t: '휴가 가는 동안 결재를 다른 사람이 대신하게 하려면요?', tag: '결재 처리' },
  { c: 'd6', p: 'agent-tools', o: 'handoff', t: '다음 주 결재 권한 김대리한테 넘겨줘', tag: '결재 처리' },
  { c: 'd7', p: 'voc', o: 'none', t: '오늘 점심 메뉴 뭐예요?', tag: '인사정보' },
  { c: 'd7', p: 'voc', o: 'none', t: '사내 주차 등록은 어떻게 하나요?', tag: '자산 등록·조회' },
  { c: 'd7', p: 'agent-tools', o: 'none', t: '날씨 알려줘', tag: '조직' },
];

const ref = (id: string, serviceId: string, method: string, path: string, summary: string): OperationRef => ({ id, serviceId, method: method as OperationRef['method'], path, summary });
const META: Record<string, { title: string; summary: string; kind: DemandKind; api?: DemandCluster['suggestedApi']; rel?: OperationRef }> = {
  d1: { title: '배송 지연 사전 알림', summary: '배송이 늦어질 것 같은 주문을 미리 찾고 고객에게 알리고 싶어 한다', kind: 'new-api', api: { method: 'GET', path: '/api/deliveries/delays', summary: '지연 위험 주문 조회와 알림' } },
  d2: { title: '법인카드 사용 내역 조회', summary: '법인카드 승인 내역을 보고 정산과 맞춰 보고 싶어 한다', kind: 'new-api', api: { method: 'GET', path: '/api/corporate-cards/transactions', summary: '법인카드 사용 내역 조회' } },
  d3: { title: '회의실 예약', summary: '회의실 빈 시간을 찾고 예약·취소하고 싶어 한다', kind: 'new-api', api: { method: 'POST', path: '/api/meeting-rooms/reservations', summary: '회의실 예약' } },
  d4: { title: '세금계산서 발행 실패 확인', summary: '발행에 실패한 세금계산서와 사유를 보고 재발행하고 싶어 한다', kind: 'new-api', api: { method: 'GET', path: '/api/invoices/failures', summary: '발행 실패 세금계산서 조회' } },
  d5: { title: '남은 연차 확인', summary: '남은 휴가 일수를 묻는다 — 잔여 휴가 조회 API 가 있는데 "연차" 표현을 못 잡았다', kind: 'hint-gap', rel: ref('hr.getLeaveBalance', 'hr-service', 'GET', '/api/leaves/balance', '잔여 휴가 조회') },
  d6: { title: '결재 대신 맡기기', summary: '부재 중 결재를 다른 사람에게 맡기려 한다 — 대결자 지정 API 가 있다', kind: 'hint-gap', rel: ref('approval.setDelegate', 'approval-service', 'POST', '/api/approval-lines/delegate', '대결자 지정') },
  d7: { title: '사내 생활 문의', summary: '점심 메뉴, 주차, 날씨 등 업무 API 와 무관한 질문', kind: 'out-of-scope' },
};

function questions(): DemandQuestion[] {
  const now = Date.parse('2026-11-28T09:00:00Z');
  return Q.map((q, i) => ({ at: new Date(now - i * 7.3 * 3600e3).toISOString(), profileId: q.p, outcome: q.o, input: q.t, nearestTag: q.tag, nearestOperation: null, topP: null }));
}

function report(): DemandReport {
  const clusters: DemandCluster[] = Object.entries(META).map(([id, m]) => {
    const rs = Q.filter((q) => q.c === id);
    const tagCount = new Map<string, number>();
    rs.forEach((q) => tagCount.set(q.tag, (tagCount.get(q.tag) ?? 0) + 1));
    return {
      id, title: m.title, summary: m.summary, kind: m.kind, count: rs.length,
      none: rs.filter((q) => q.o === 'none').length, handoff: rs.filter((q) => q.o === 'handoff').length,
      nearestTag: [...tagCount.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null,
      examples: rs.slice(0, 3).map((q) => q.t), profileIds: [...new Set(rs.map((q) => q.p))],
      suggestedApi: m.api ?? null, relatedOperation: m.rel ?? null,
    };
  });
  return { id: 'dr-mock', createdAt: new Date().toISOString(), days: 30, questionCount: Q.length, uniqueCount: Q.length, model: 'llm-internal-32b (목업)', promptTokens: 1840, completionTokens: 910, latencyMs: 3400, clusters };
}

let last: DemandReport | null = report();
export const mockDemand = {
  overview: (days: number): DemandOverview => {
    const qs = questions();
    const none = qs.filter((q) => q.outcome === 'none').length;
    return { days, total: qs.length, none, handoff: qs.length - none, questions: qs, report: last };
  },
  run: (): DemandReport => (last = report()),
};
