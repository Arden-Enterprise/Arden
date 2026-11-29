import { Component, type ErrorInfo, type ReactNode } from "react";
import { isStaleChunkError, reloadForStaleChunk } from "./staleChunk";

type Props = {
  children: ReactNode;
  fallback?: ReactNode | ((error: Error, reset: () => void) => ReactNode);
};

type State = {
  hasError: boolean;
  error: Error | null;
};

export class ErrorBoundary extends Component<Props, State> {
  override state: State = { hasError: false, error: null };

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, error };
  }

  override componentDidCatch(error: Error, errorInfo: ErrorInfo): void {
    console.error("Uncaught render error:", error, errorInfo);
    if (isStaleChunkError(error)) reloadForStaleChunk();
  }

  reset = () => {
    this.setState({ hasError: false, error: null });
  };

  override render() {
    if (this.state.hasError && this.state.error) {
      if (typeof this.props.fallback === "function") {
        return this.props.fallback(this.state.error, this.reset);
      }
      if (this.props.fallback) {
        return this.props.fallback;
      }
      if (isStaleChunkError(this.state.error)) {
        // "Try again" would request the same missing file; only a reload loads the current release.
        return (
          <main className="workspace-page" role="alert" style={{ padding: "2rem" }}>
            <div className="island island-empty">
              <h3>Arden was updated</h3>
              <p>Reload to open this page.</p>
              <button type="button" className="secondary-button" onClick={() => window.location.reload()}>
                Reload
              </button>
            </div>
          </main>
        );
      }
      return (
        <main className="workspace-page" role="alert" style={{ padding: "2rem" }}>
          <div className="island island-empty">
            <h3>Something went wrong</h3>
            <p>Couldn’t open this page.</p>
            <button type="button" className="secondary-button" onClick={this.reset}>
              Try again
            </button>
          </div>
        </main>
      );
    }
    return this.props.children;
  }
}
