import type { ReactNode } from "react";
import { IslandTable } from "../shared/IslandTable";

export function WorkspaceFilesTable({ label, dateLabel, children, footer }: {
  label: string;
  dateLabel: string;
  children: ReactNode;
  footer?: ReactNode;
}) {
  return <IslandTable label={label} className="release-document-register workspace-file-list" minWidth={0}
    columns="minmax(0, 1fr) minmax(136px, .28fr) 40px"
    headers={["Document", dateLabel, <span className="sr-only">Actions</span>]} footer={footer}>
    {children}
  </IslandTable>;
}
