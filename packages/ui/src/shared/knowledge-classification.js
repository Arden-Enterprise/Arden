export const knowledgeClassifications = ["INTERNAL", "CONFIDENTIAL", "RESTRICTED"];
export function isKnowledgeClassification(value) {
    return typeof value === "string" && knowledgeClassifications.some((classification) => classification === value);
}
