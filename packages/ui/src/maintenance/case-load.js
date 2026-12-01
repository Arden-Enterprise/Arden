export function startCaseLoad(state) {
    state.request += 1;
    return state.request;
}
/** Keeps only the newest case read. A minimal result drops history from any earlier read. */
export function caseLoadVisible(state, request, item, history) {
    if (state.request !== request)
        return null;
    if (item.kind === "minimal")
        return { item, history: { items: [], nextCursor: null } };
    return { item, history };
}
