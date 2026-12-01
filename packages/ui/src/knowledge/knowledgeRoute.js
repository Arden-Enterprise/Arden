export const emptyKnowledgeRoute = { home: { kind: "home" }, reviews: { kind: "reviews" } };
export function sameKnowledgeLocation(left, right) {
    return JSON.stringify(left) === JSON.stringify(right);
}
