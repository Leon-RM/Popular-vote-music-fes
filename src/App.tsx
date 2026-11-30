import { Suspense, lazy } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AudiencePage } from './pages/AudiencePage';

// Code-split /stage and /admin so audience phones on / never download them
const StagePage = lazy(() => import('./pages/StagePage'));
const AdminPage = lazy(() => import('./pages/AdminPage'));

function RouteLoadingFallback() {
  return (
    <div className="min-h-dvh flex items-center justify-center p-4 text-sm font-semibold">
      กำลังโหลดหน้าจอ...
    </div>
  );
}

export function App() {
  return (
    <BrowserRouter>
      <Suspense fallback={<RouteLoadingFallback />}>
        <Routes>
          <Route path="/" element={<AudiencePage />} />
          <Route path="/stage" element={<StagePage />} />
          <Route path="/admin" element={<AdminPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </Suspense>
    </BrowserRouter>
  );
}

export default App;
