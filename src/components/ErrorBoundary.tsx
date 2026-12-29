import { Component, type ErrorInfo, type ReactNode } from 'react';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { hasError: false, message: '' };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: error.message || 'An unexpected interface error occurred.',
    };
  }

  componentDidCatch(_error: Error, _info: ErrorInfo): void {
    // Kept quiet in production UI; user sees a clean recovery screen.
  }

  render(): ReactNode {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen flex items-center justify-center bg-[#140A3D] px-6 py-12 text-white">
          <div className="w-full max-w-md rounded-[2rem] border border-white/20 bg-white/10 p-7 text-center backdrop-blur-2xl shadow-2xl">
            <p className="font-script text-3xl font-bold text-white leading-none">Passlingo</p>
            <h1 className="mt-4 font-display text-xl font-bold">Something went wrong</h1>
            <p className="mt-2 text-sm text-white/75 leading-relaxed">{this.state.message}</p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="mt-6 rounded-full bg-[#D93829] px-6 py-3 text-sm font-semibold text-white shadow-lg hover:bg-[#BE2F22] transition-colors"
            >
              Reload app
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
