import { createContext, useContext } from "react";
export const WorkspaceNavigationContext = createContext(null);
export function useWorkspaceNavigation() {
    return useContext(WorkspaceNavigationContext);
}
