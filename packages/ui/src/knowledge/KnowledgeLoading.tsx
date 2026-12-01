export function KnowledgeLoading({ label, className = "" }: { label: string; className?: string }) {
  return <div className={`knowledge-loading ${className}`} role="status">
    <span className="knowledge-loading-spinner" aria-hidden="true" />
    {label}
  </div>;
}
