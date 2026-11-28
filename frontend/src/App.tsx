import { useEffect, useRef, useState } from 'react';
import { NavLink, Outlet } from 'react-router-dom';
import {
  Activity, BookOpen, ChevronDown, FlaskConical, GitPullRequest, LayoutDashboard,
  Plug, Settings as SettingsIcon, Sparkles, SquareStack, Wand2,
} from 'lucide-react';
import { API_MODE } from './api/client';
import { useAppData } from './AppData';
import { NetBadge, useToast } from './components/ui';

// 핵심 메시지대로 나눈다: 매 요청을 처리하는 쪽(판단 모델) / 코드가 바뀔 때만 도는 쪽(LLM) / 둘의 품질을 재는 쪽
const NAV = [
  { group: null, items: [{ to: '/', label: '개요', icon: LayoutDashboard }] },
  { group: '요청 라우팅', note: '매 요청 · 판단 모델', items: [
    { to: '/playground', label: '플레이그라운드', icon: Wand2 },
    { to: '/profiles', label: '활용 프로파일', icon: SquareStack },
    { to: '/monitor', label: '라우팅 모니터', icon: Activity },
  ] },
  { group: '명세 관리', note: '코드 변경 시 · LLM', items: [
    { to: '/services', label: '연결 서비스', icon: Plug },
    { to: '/catalog', label: 'API 카탈로그', icon: BookOpen },
    { to: '/enrichment', label: '명세 보강', icon: Sparkles, badge: 'enrich' },
    { to: '/pipelines', label: '파이프라인', icon: GitPullRequest, badge: 'pipeline' },
  ] },
  { group: '품질 · 설정', items: [
    { to: '/evaluation', label: '평가셋', icon: FlaskConical },
    { to: '/settings', label: '설정', icon: SettingsIcon },
  ] },
];

export default function App() {
  const { catalog } = useAppData();
  // 실연동이면 실제 검토 대기 수, 목업이면 목업 값. 파이프라인은 아직 목업이라 실연동에선 숨긴다.
  const pending = catalog.operations.filter((o) => o.hintStatus === 'pending').length;
  const badges: Record<string, number> = API_MODE === 'mock' ? { enrich: 6, pipeline: 1 } : { enrich: pending, pipeline: 0 };
  return (
    <div className="app">
      <aside className="sidebar">
        <div className="brand">
          <BrandMark />
          <div>
            <div className="brand-name">SpecRoute</div>
            <div className="brand-sub">명세 기반 API 라우팅</div>
          </div>
        </div>
        <nav className="nav">
          {NAV.map((g, gi) => (
            <div key={gi}>
              {g.group && <div className="nav-group">{g.group}{'note' in g && g.note && <span className="nav-note">{g.note}</span>}</div>}
              {g.items.map((it) => (
                <NavLink key={it.to} to={it.to} end={it.to === '/'}>
                  <it.icon size={15} strokeWidth={1.75} />{it.label}
                  {'badge' in it && it.badge && badges[it.badge] > 0 && <span className="count">{badges[it.badge]}</span>}
                </NavLink>
              ))}
            </div>
          ))}
        </nav>
        <div className="sidebar-foot">
          <div>v0.1 · 1단계 UI 목업</div>
          <div>데이터 {API_MODE === 'mock' ? '목업 JSON' : '백엔드 API'}</div>
        </div>
      </aside>
      <div className="main">
        <div className="sheet">
          <header className="topbar">
            {API_MODE === 'mock' && <span className="env-flag" title="모든 서비스명·수치는 가상입니다">가상 데이터</span>}
            {API_MODE === 'live' && <span className="env-flag live" title="카탈로그·명세 보강·플레이그라운드·설정은 실제 백엔드, 개요·모니터·파이프라인·평가셋은 목업">실연동 · 일부 화면 목업</span>}
            <div className="spacer" />
            <EngineSwitcher />
            <button className="user-chip btn ghost">관리자</button>
          </header>
          <main className="content">
            <Outlet />
          </main>
        </div>
      </div>
    </div>
  );
}

/** 로고: 입력 하나가 1차(tag)에서 갈라지고 2차(operation)에서 하나로 정해지는 2단계 라우팅 */
function BrandMark() {
  return (
    <svg className="brand-mark" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden>
      <circle cx="4" cy="12" r="2.2" fill="currentColor" stroke="none" />
      <path d="M6.2 12H10M10 12l4-6M10 12l4 6M10 12h4" />
      <path d="M14 18h4" opacity=".35" /><path d="M14 6h4" opacity=".35" />
      <path d="M14 12h4.5" />
      <rect x="18.5" y="9.8" width="4.4" height="4.4" rx="1" fill="currentColor" stroke="none" />
    </svg>
  );
}

/** 상단 엔진 전환 — 외부망 데모(Jev) ↔ 사내 모델 교체가 한 번의 선택으로 가능함을 보여준다 */
function EngineSwitcher() {
  const { engines, settings, engine, setActiveEngine } = useAppData();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const active = engine(settings.decisionEngine.activeEngineId)!;
  useEffect(() => {
    const h = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, []);
  const decisionEngines = engines.filter((e) => e.kind === 'systemone' || e.kind === 'mock');
  return (
    <div ref={ref} style={{ position: 'relative' }}>
      <button className={`engine-chip ${active.sendsDataExternally ? 'external' : ''}`} onClick={() => setOpen(!open)}>
        <span className="small faint">판단 엔진</span>
        <b>{active.name}</b>
        <NetBadge external={active.sendsDataExternally} />
        <ChevronDown size={14} color="var(--text-3)" />
      </button>
      {open && (
        <div className="card" style={{ position: 'absolute', right: 0, top: 38, width: 360, zIndex: 30, padding: 6, boxShadow: '0 10px 28px rgba(30,28,24,.12)' }}>
          <div className="tiny faint" style={{ padding: '6px 10px' }}>기본 판단 엔진 (systemone 호환 어댑터) · 프로파일별 재정의 가능</div>
          {decisionEngines.map((e) => (
            <div key={e.id} className={`list-item ${e.id === active.id ? 'sel' : ''}`} style={{ borderRadius: 6, borderBottom: 0 }}
              onClick={async () => { await setActiveEngine(e.id); setOpen(false); toast(<>기본 판단 엔진을 <b>{e.name}</b>(으)로 전환했습니다</>); }}>
              <div className="row">
                <b>{e.name}</b><NetBadge external={e.sendsDataExternally} />
                <span className="faint tiny" style={{ marginLeft: 'auto' }}>{e.vendor}</span>
              </div>
              <div className="tiny faint mt-8 mono">{e.protocol} · {e.endpoint}</div>
              {e.note && <div className="tiny muted" style={{ marginTop: 3 }}>{e.note}</div>}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
