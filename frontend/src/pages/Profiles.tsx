import { Link } from 'react-router-dom';
import { Bot, FileText, Headphones, Plus, Repeat, Wand2 } from 'lucide-react';
import { api, useApi } from '../api/client';
import type { UseCase } from '../api/types';
import { useAppData } from '../AppData';
import { Card, EngineTag, Loading, PageHeader, fmt, pct } from '../components/ui';

export const USECASE: Record<UseCase, { label: string; icon: typeof Bot; tone: 'blue' | 'violet' | 'green' | 'amber' }> = {
  'agent-tools': { label: 'AI 에이전트 도구 라우팅', icon: Bot, tone: 'blue' },
  'cr-impact': { label: 'CR 영향 분석', icon: FileText, tone: 'violet' },
  'interface-mapping': { label: '연계 인터페이스 매핑', icon: Repeat, tone: 'green' },
  voc: { label: 'VOC/문의 라우팅', icon: Headphones, tone: 'amber' },
};
const ACTION_LABEL = { 'mcp-expose': 'MCP 도구 노출', webhook: '웹훅', ticket: '티켓 생성', report: '리포트', handoff: '이관' };
const INPUT_LABEL = { 'natural-language': '자연어 요청', 'change-request': '변경요청서', 'interface-spec': '연계 전문', inquiry: '문의' };

export default function Profiles() {
  const { data } = useApi(api.profiles);
  const { engine } = useAppData();
  if (!data) return <Loading />;
  return (
    <>
      <PageHeader title="활용 프로파일" desc="카탈로그와 엔진은 하나. 질문·선택 방식·임계값·후속 액션만 프로파일마다 다릅니다."
        actions={<Link to="/profiles/new" className="btn primary"><Plus size={14} />새 프로파일</Link>} />
      <Card flush>
        <table className="table">
          <thead><tr><th>프로파일</th><th>입력</th><th>선택 · 임계값</th><th>판단 엔진</th><th>후속 액션</th><th className="num">7일 요청</th><th className="num">자동 처리</th><th className="num">정확도</th><th /></tr></thead>
          <tbody>
            {data.map((p) => (
              <tr key={p.id}>
                <td style={{ maxWidth: 340 }}><b style={{ fontWeight: 600 }}>{p.name}</b><div className="tiny faint" style={{ marginTop: 2 }}>{p.description}</div></td>
                <td className="small">{INPUT_LABEL[p.inputType]}</td>
                <td className="small nowrap">{p.selection === 'multi' ? `다중 (최대 ${p.maxSelections})` : '단일'} · ≥{Math.round(p.thresholds.operation * 100)}%</td>
                <td className="small nowrap"><EngineTag engine={engine(p.engineId)} /></td>
                <td className="small faint">{[...new Set(p.actions.map((a) => ACTION_LABEL[a.type]))].join(', ')}</td>
                <td className="num">{fmt(p.stats.requests7d)}</td>
                <td className="num">{p.stats.autoRate ? pct(p.stats.autoRate, 0) : '—'}</td>
                <td className="num">{p.stats.accuracy ? pct(p.stats.accuracy) : '—'}</td>
                <td><Link to={`/playground?profile=${p.id}`} className="btn sm"><Wand2 size={13} />테스트</Link></td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
    </>
  );
}
