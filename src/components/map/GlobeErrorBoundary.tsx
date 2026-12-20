import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
  message: string;
}

/**
 * Catches CesiumJS / WebGL failures (for example on machines without WebGL)
 * and shows a usable fallback instead of a blank page.
 */
export class GlobeErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false, message: '' };

  static getDerivedStateFromError(error: unknown): State {
    return { hasError: true, message: error instanceof Error ? error.message : 'The 3D globe could not start.' };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    // Keep the console useful for debugging but do not crash the app.
    console.error('Globe view failed:', error, info.componentStack);
  }

  private reset = () => this.setState({ hasError: false, message: '' });

  render() {
    if (this.state.hasError) {
      return (
        <div
          className="flex h-full min-h-[280px] flex-col items-center justify-center gap-3 rounded-lg border border-dashed border-line bg-deep p-6 text-center"
          role="alert"
        >
          <span className="flex h-10 w-10 items-center justify-center rounded-full border border-warn/40 bg-warn/10 text-warn">
            <AlertTriangle className="h-5 w-5" aria-hidden />
          </span>
          <p className="text-sm font-semibold">3D globe unavailable</p>
          <p className="max-w-md text-xs leading-relaxed text-muted">
            The CesiumJS globe needs WebGL and its static assets from <code className="font-mono text-ink/80">/cesium</code>. Other views (Mission
            Control map, drift forecast, signal monitor) still work. Details: {this.state.message}
          </p>
          <button type="button" className="btn btn-ghost mt-1" onClick={this.reset}>
            <RefreshCw className="h-4 w-4" aria-hidden />
            Try again
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}
