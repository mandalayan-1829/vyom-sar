import type { ReactNode } from 'react';
import type { SarSnapshot } from '../../types';
import { useApp } from '../../context/AppContext';
import { PageError, PageLoading } from '../ui/States';

/**
 * Renders children with the shared snapshot, or the loading / error state.
 * Pages stay usable with the last good snapshot if a refresh fails.
 */
export function SnapshotGate({ title, children }: { title: string; children: (snapshot: SarSnapshot) => ReactNode }) {
  const { snapshot, status, error, retry } = useApp();

  if (snapshot) return <>{children(snapshot)}</>;
  if (status === 'error') {
    return <PageError title={`${title} · data link error`} message={error ?? 'Unable to load scenario data.'} onRetry={retry} />;
  }
  return <PageLoading title={title} />;
}
