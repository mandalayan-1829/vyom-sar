import { Suspense, lazy } from 'react';
import { BrowserRouter, Route, Routes } from 'react-router-dom';
import { AppProvider } from './context/AppContext';
import AppLayout from './components/layout/AppLayout';
import { PageLoading } from './components/ui/States';
import MissionControl from './pages/MissionControl';
import SignalMonitor from './pages/SignalMonitor';
import DriftPrediction from './pages/DriftPrediction';
import RescueOperations from './pages/RescueOperations';
import PowerAnalytics from './pages/PowerAnalytics';
import SystemSettings from './pages/SystemSettings';
import NotFound from './pages/NotFound';

// The tracking page pulls in CesiumJS, so it loads on demand.
const MaritimeTracking = lazy(() => import('./pages/MaritimeTracking'));

export default function App() {
  return (
    <BrowserRouter>
      <AppProvider>
        <Routes>
          <Route element={<AppLayout />}>
            <Route index element={<MissionControl />} />
            <Route
              path="tracking"
              element={
                <Suspense fallback={<PageLoading title="Maritime Tracking" />}>
                  <MaritimeTracking />
                </Suspense>
              }
            />
            <Route path="signal" element={<SignalMonitor />} />
            <Route path="drift" element={<DriftPrediction />} />
            <Route path="rescue" element={<RescueOperations />} />
            <Route path="power" element={<PowerAnalytics />} />
            <Route path="settings" element={<SystemSettings />} />
            <Route path="*" element={<NotFound />} />
          </Route>
        </Routes>
      </AppProvider>
    </BrowserRouter>
  );
}
