import { useCallback, useEffect, useRef, useState } from "react";
import { matchesPublicationScope } from "@arden/domain";
import { listPublishedKnowledge } from "../shared/api-client";
const scopes = { organization: "ORGANIZATION", shared: "SHARED", other: "ALL_READABLE" };
const sources = Object.keys(scopes);
const empty = () => ({ organization: { items: [], status: "loading" },
    shared: { items: [], status: "loading" }, other: { items: [], status: "loading" } });
/** Scope compatibility check, not authorization: the API remains the reader authority. */
export function homeSourceItems(items, source) {
    if (!Array.isArray(items) || items.some(item => !item || typeof item.id !== "string" || typeof item.draftId !== "string"
        || typeof item.title !== "string" || (item.targetReaders != null && !["ORGANIZATION", "DEPARTMENT", "SELECTED_MEMBERS"].includes(item.targetReaders.mode)))) {
        throw new Error("Invalid publication list");
    }
    if (source === "other")
        return items.filter(item => item.targetReaders == null);
    if (items.some(item => !matchesPublicationScope(item.targetReaders?.mode, scopes[source])))
        throw new Error("Publication scope unavailable");
    return items;
}
export function useHomePublications(platform, organizationId) {
    const [views, setViews] = useState(empty);
    const generation = useRef({ organization: 0, shared: 0, other: 0 });
    useEffect(() => () => { for (const source of sources)
        generation.current[source]++; }, []);
    const refresh = useCallback(async (onlySource) => {
        const requested = onlySource ? [onlySource] : sources;
        // A background refresh keeps a ready list on screen until its replacement arrives; only a view
        // with nothing to show yet waits as "loading". A failed refresh still clears it (below).
        setViews(previous => Object.fromEntries(sources.map(source => [source, !requested.includes(source) || previous[source].status === "ready"
                ? previous[source] : { ...previous[source], status: "loading" }])));
        await Promise.all(requested.map(async (source) => {
            const request = ++generation.current[source];
            const current = () => request === generation.current[source];
            try {
                const items = homeSourceItems(await listPublishedKnowledge(platform, organizationId, scopes[source]), source);
                if (current())
                    setViews(previous => ({ ...previous, [source]: { items, status: "ready" } }));
            }
            catch {
                // A failed refresh must not leave previously readable titles/counts visible.
                if (current())
                    setViews(previous => ({ ...previous, [source]: { items: [], status: "error" } }));
            }
        }));
    }, [platform, organizationId]);
    const forget = useCallback((id) => {
        setViews(previous => Object.fromEntries(sources.map(source => [source, { ...previous[source],
                items: previous[source].items.filter(item => item.id !== id) }])));
    }, []);
    return { views, refresh, forget };
}
