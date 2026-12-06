import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { createHashRouter, RouterProvider } from 'react-router-dom';
// 서체는 npm 으로 자체 호스팅 — 사내망(인터넷 차단)에서도 동일하게 렌더링
import '@fontsource/ibm-plex-sans-kr/400.css';
import '@fontsource/ibm-plex-sans-kr/500.css';
import '@fontsource/ibm-plex-sans-kr/600.css';
import '@fontsource/ibm-plex-mono/400.css';
import '@fontsource/ibm-plex-mono/600.css';
import './styles.css';
import App from './App';
import { AppDataProvider } from './AppData';
import { ToastProvider } from './components/ui';
import Overview from './pages/Overview';
import Catalog from './pages/Catalog';
import Enrichment from './pages/Enrichment';
import Playground from './pages/Playground';
import Profiles from './pages/Profiles';
import ProfileWizard from './pages/ProfileWizard';
import Monitor from './pages/Monitor';
import Pipelines from './pages/Pipelines';
import Evaluation from './pages/Evaluation';
import SettingsPage from './pages/Settings';
import Services from './pages/Services';
import Guide from './pages/Guide';
import Demand from './pages/Demand';

// 해시 라우터: 정적 파일만으로 배포/캡처 가능(서버 rewrite 불필요)
const router = createHashRouter([
  {
    path: '/',
    element: <App />,
    children: [
      { index: true, element: <Overview /> },
      { path: 'flow', element: <Playground /> }, // 예전 링크 (라우팅 흐름 → 플레이그라운드로 합침)
      { path: 'map', element: <Playground /> },
      { path: 'services', element: <Services /> },
      { path: 'catalog', element: <Catalog /> },
      { path: 'catalog/:opId', element: <Catalog /> },
      { path: 'enrichment', element: <Enrichment /> },
      { path: 'playground', element: <Playground /> },
      { path: 'profiles', element: <Profiles /> },
      { path: 'profiles/new', element: <ProfileWizard /> },
      { path: 'monitor', element: <Monitor /> },
      { path: 'demand', element: <Demand /> },
      { path: 'guide', element: <Guide /> },
      { path: 'pipelines', element: <Pipelines /> },
      { path: 'evaluation', element: <Evaluation /> },
      { path: 'settings', element: <SettingsPage /> },
    ],
  },
]);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ToastProvider>
      <AppDataProvider>
        <RouterProvider router={router} />
      </AppDataProvider>
    </ToastProvider>
  </StrictMode>,
);
