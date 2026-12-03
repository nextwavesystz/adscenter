import { AlertTriangle, RefreshCw } from 'lucide-react';
import { Component, type ErrorInfo, type ReactNode } from 'react';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = {
    hasError: false,
    message: '',
  };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: error?.message || 'Hitilafu isiyotarajiwa imetokea.',
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('App ErrorBoundary caught:', error, info.componentStack);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex min-h-screen items-center justify-center bg-[#050E1F] p-6 text-white">
          <div className="w-full max-w-md rounded-[28px] border border-white/15 bg-[#0B1B3A] p-6 text-center shadow-2xl">
            <div className="mx-auto grid size-14 place-items-center rounded-full bg-amber-500/15 text-amber-300">
              <AlertTriangle className="size-7" aria-hidden="true" />
            </div>
            <h1 className="mt-4 font-display text-xl font-bold">
              Kuna Hitilafu Ndogo Imetokea
            </h1>
            <p className="mt-2 text-xs leading-relaxed text-blue-100/80">
              Tafadhali pakia upya ukurasa kuendelea na akaunti yako ya AdsCenter.
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="mt-5 inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-2xl bg-[#155EEF] px-5 py-2.5 text-sm font-bold text-white transition hover:bg-[#1D6BFF]"
            >
              <RefreshCw className="size-4" aria-hidden="true" />
              <span>Pakia Upya</span>
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
