import type { ReactNode } from "react";
import { WorkspacePageHeader } from "../shared/WorkspacePageContent";

export function KnowledgeNotice({ title, children, tone = "blue" }: { title: string; children: ReactNode; tone?: "amber" | "jade" | "blue" | "danger" }) {
  return <div className={`knowledge-notice knowledge-tone-${tone}`}><div><strong>{title}</strong><p>{children}</p></div></div>;
}

export function KnowledgeHeading({ eyebrow, title, description, action }: { eyebrow: string; title: string; description?: string; action?: ReactNode }) {
  return <WorkspacePageHeader className="knowledge-heading" eyebrow={eyebrow} title={title} description={description} action={action} />;
}
