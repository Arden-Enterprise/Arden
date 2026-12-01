import { createContext, useContext } from "react";
export const StatusIslandContext = createContext(null);
export function useStatusIsland() {
    return useContext(StatusIslandContext);
}
