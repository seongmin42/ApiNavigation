import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { api } from './api/client';
import type { CatalogResponse, Engine, LlmProvider, OperationSummary, Settings } from './api/types';
import { Loading } from './components/ui';

/** 여러 화면이 공유하는 참조 데이터(판단 엔진, 보강 LLM, 설정, 카탈로그) */
interface AppData {
  engines: Engine[];
  llms: LlmProvider[];
  /** 기본 보강 LLM (설정의 enrichment.activeLlmId) */
  activeLlm: LlmProvider | undefined;
  setLlms: (l: LlmProvider[]) => void;
  setEngines: (e: Engine[]) => void;
  settings: Settings;
  catalog: CatalogResponse;
  engine: (id?: string | null) => Engine | undefined;
  op: (id: string) => OperationSummary | undefined;
  serviceName: (id: string) => string;
  setActiveEngine: (id: string) => Promise<void>;
  setSettings: (s: Settings) => void;
  setCatalog: (c: CatalogResponse) => void;
  reloadCatalog: () => Promise<void>;
}
const Ctx = createContext<AppData | null>(null);

export function AppDataProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<{ engines: Engine[]; llms: LlmProvider[]; settings: Settings; catalog: CatalogResponse } | null>(null);
  useEffect(() => {
    Promise.all([api.engines(), api.llms(), api.settings(), api.catalog()])
      .then(([engines, llms, settings, catalog]) => setState({ engines, llms, settings, catalog }));
  }, []);
  if (!state) return <Loading />;
  const opMap = new Map(state.catalog.operations.map((o) => [o.id, o]));
  const value: AppData = {
    ...state,
    engine: (id) => state.engines.find((e) => e.id === id),
    activeLlm: state.llms.find((l) => l.id === state.settings.enrichment.activeLlmId),
    setLlms: (l) => setState({ ...state, llms: l }),
    setEngines: (e) => setState({ ...state, engines: e }),
    op: (id) => opMap.get(id),
    serviceName: (id) => state.catalog.services.find((s) => s.id === id)?.displayName ?? id,
    setActiveEngine: async (id) => {
      const next = { ...state.settings, decisionEngine: { ...state.settings.decisionEngine, activeEngineId: id } };
      const saved = await api.saveSettings(next);
      setState({ ...state, settings: saved });
    },
    setSettings: (s) => setState({ ...state, settings: s }),
    setCatalog: (c) => setState({ ...state, catalog: c }),
    reloadCatalog: async () => setState({ ...state, catalog: await api.catalog() }),
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export const useAppData = () => {
  const v = useContext(Ctx);
  if (!v) throw new Error('AppDataProvider missing');
  return v;
};
