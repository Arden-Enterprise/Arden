import { createContext, useContext } from "react";
export const ShellBridgeContext = createContext(null);
export function useShellBridge() {
    return useContext(ShellBridgeContext);
}
