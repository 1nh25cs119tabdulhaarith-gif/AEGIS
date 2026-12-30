import React from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, State> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): State {
    let display = error.message || 'An unexpected application error occurred.';
    try {
      const parsed = JSON.parse(display);
      if (parsed && parsed.error && parsed.operationType) {
        display = `Database ${parsed.operationType} error on ${parsed.path || 'record'}: ${parsed.error}`;
      }
    } catch {
      // Non-JSON error message
    }
    return { hasError: true, message: display };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-[#050507] text-[#f5f5f2] flex items-center justify-center p-6">
          <div className="max-w-lg w-full bg-[#0f1116] border border-white/12 rounded-xl p-6 shadow-2xl">
            <div className="flex items-start gap-3">
              <AlertTriangle className="w-5 h-5 text-red-400 shrink-0 mt-0.5" />
              <div className="space-y-3">
                <h1 className="text-lg font-semibold text-[#f5f5f2]">
                  Unable to render workspace
                </h1>
                <p className="text-sm text-zinc-400 leading-relaxed">{this.state.message}</p>
                <button
                  type="button"
                  onClick={() => window.location.reload()}
                  className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-[#050507] bg-[#f5f5f2] rounded-lg hover:bg-white transition-colors cursor-pointer"
                >
                  <RefreshCw className="w-4 h-4" />
                  Reload application
                </button>
              </div>
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
