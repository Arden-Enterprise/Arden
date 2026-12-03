import { useEffect, useRef } from "react";

export type ImproveNoteResult =
  | { status: "working" }
  | { status: "preview"; body: string; replacement: string }
  | { status: "unchanged" | "error" | "stale"; message: string };

export function ImproveNoteTools({ result, onClose, onApply, onRetry }: {
  result: ImproveNoteResult;
  onClose: () => void;
  onApply: () => void;
  onRetry?: () => void;
}) {
  const bar = useRef<HTMLDivElement>(null);
  useEffect(() => { bar.current?.focus({ preventScroll: true }); }, []);

  return <div ref={bar} tabIndex={-1} className="improve-note-tools" role="group" aria-label="Improve Writing"
    data-state={result.status}>
    <span className="improve-note-status" role={result.status === "error" ? "alert" : "status"}>
      {result.status === "working" && <><span className="knowledge-loading-spinner" aria-hidden="true" />Working…</>}
      {result.status === "preview" && "Review suggested changes"}
      {"message" in result && result.message}
    </span>
    <button type="button" className="secondary-button" onClick={onClose}>
      {result.status === "working" ? "Cancel" : "Dismiss"}
    </button>
    {result.status === "preview" && <button type="button" className="primary-button" onClick={onApply}>Apply</button>}
    {result.status === "error" && onRetry && <button type="button" className="secondary-button" onClick={onRetry}>Try again</button>}
  </div>;
}
