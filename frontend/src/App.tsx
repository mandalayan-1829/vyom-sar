import { Suspense, lazy } from 'react';
import { BrowserRouter, Route, Routes } from 'react-router-dom';
import { AppProvider } from './context/AppContext';
import AppLayout from './components/layout/AppLayout';
import { PageLoading } from './components/ui/States';
import MissionControl from './pages/MissionControl';
import NotFound from './pages/NotFound';

// Mission Control is the entry page, so it loads with the shell.
// The other pages load on demand to keep the initial bundle small.
const MaritimeTracking = lazy(() => import('./pages/MaritimeTracking'));
const SignalMonitor = lazy(() => import('./pages/SignalMonitor'));
const DriftPrediction = lazy(() => import('./pages/DriftPrediction'));
const RescueOperations = lazy(() => import('./pages/RescueOperations'));
const PowerAnalytics = lazy(() => import('./pages/PowerAnalytics'));
const SystemSettings = lazy(() => import('./pages/SystemSettings'));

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
            <Route
              path="signal"
              element={
                <Suspense fallback={<PageLoading title="Satellite Signal Monitor" />}>
                  <SignalMonitor />
                </Suspense>
              }
            />
            <Route
              path="drift"
              element={
                <Suspense fallback={<PageLoading title="Drift Prediction" />}>
                  <DriftPrediction />
                </Suspense>
              }
            />
            <Route
              path="rescue"
              element={
                <Suspense fallback={<PageLoading title="Rescue Operations" />}>
                  <RescueOperations />
                </Suspense>
              }
            />
            <Route
              path="power"
              element={
                <Suspense fallback={<PageLoading title="Power Analytics" />}>
                  <PowerAnalytics />
                </Suspense>
              }
            />
            <Route
              path="settings"
              element={
                <Suspense fallback={<PageLoading title="System Settings" />}>
                  <SystemSettings />
                </Suspense>
              }
            />
            <Route path="*" element={<NotFound />} />
          </Route>
        </Routes>
      </AppProvider>
    </BrowserRouter>
  );
}
