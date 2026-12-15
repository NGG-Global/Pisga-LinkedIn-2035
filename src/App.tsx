import { lazy, Suspense } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { FIELD_STARS, Stars } from './features/pisga/components/Stars';
import { LoadingState } from './features/pisga/components/StatusMessage';
import { config } from './features/pisga/config';
import { ClosedScreen } from './features/pisga/participant/ClosedScreen';
import { ParticipantApp } from './features/pisga/participant/ParticipantApp';

// The facilitator and projection screens are loaded on demand: participants
// on a phone never download them.
const AdminApp = lazy(() => import('./features/pisga/admin/AdminApp').then((m) => ({ default: m.AdminApp })));
const ProjectionScreen = lazy(() =>
  import('./features/pisga/presentation/ProjectionScreen').then((m) => ({ default: m.ProjectionScreen })),
);

function NotAvailable() {
  return (
    <div className="pz-app">
      <div className="pz-phone">
        <Stars stars={FIELD_STARS} />
        <ClosedScreen />
      </div>
    </div>
  );
}

export function App() {
  return (
    <BrowserRouter basename={import.meta.env.BASE_URL.replace(/\/+$/, '') || undefined}>
      <Suspense fallback={<LoadingState />}>
        <Routes>
          <Route path="/join/:code" element={<ParticipantApp />} />
          <Route path="/join/:code/my-card" element={<ParticipantApp />} />
          <Route path="/admin" element={<AdminApp />} />
          <Route path="/admin/session/:id" element={<AdminApp />} />
          <Route path="/present/:code" element={<ProjectionScreen />} />
          <Route path="/" element={config.mode === 'mock' ? <Navigate to="/admin" replace /> : <NotAvailable />} />
          <Route path="*" element={<NotAvailable />} />
        </Routes>
      </Suspense>
    </BrowserRouter>
  );
}
