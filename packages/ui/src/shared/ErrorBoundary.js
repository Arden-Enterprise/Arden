import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { Component } from "react";
import { isStaleChunkError, reloadForStaleChunk } from "./staleChunk";
export class ErrorBoundary extends Component {
    state = { hasError: false, error: null };
    static getDerivedStateFromError(error) {
        return { hasError: true, error };
    }
    componentDidCatch(error, errorInfo) {
        console.error("Uncaught render error:", error, errorInfo);
        if (isStaleChunkError(error))
            reloadForStaleChunk();
    }
    reset = () => {
        this.setState({ hasError: false, error: null });
    };
    render() {
        if (this.state.hasError && this.state.error) {
            if (typeof this.props.fallback === "function") {
                return this.props.fallback(this.state.error, this.reset);
            }
            if (this.props.fallback) {
                return this.props.fallback;
            }
            if (isStaleChunkError(this.state.error)) {
                // "Try again" would request the same missing file; only a reload loads the current release.
                return (_jsx("main", { className: "workspace-page", role: "alert", style: { padding: "2rem" }, children: _jsxs("div", { className: "island island-empty", children: [_jsx("h3", { children: "Arden was updated" }), _jsx("button", { type: "button", className: "secondary-button", onClick: () => window.location.reload(), children: "Reload" })] }) }));
            }
            return (_jsx("main", { className: "workspace-page", role: "alert", style: { padding: "2rem" }, children: _jsxs("div", { className: "island island-empty", children: [_jsx("h3", { children: "Couldn\u2019t open this page" }), _jsx("button", { type: "button", className: "secondary-button", onClick: this.reset, children: "Try again" })] }) }));
        }
        return this.props.children;
    }
}
