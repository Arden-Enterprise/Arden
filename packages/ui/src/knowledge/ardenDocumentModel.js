import { ARDEN_DOCUMENT_PREFIX, parseSemanticDocument, serializeSemanticDocument, isAllowedSemanticLinkHref, } from "@arden/domain";
export { ARDEN_DOCUMENT_PREFIX };
function errorBlocks() {
    return [{ id: "invalid-document", type: "paragraph", props: {},
            content: [{ type: "text", text: "Document content could not be loaded.", styles: {} }], children: [] }];
}
function toEditorInline(content) {
    return content.map((item) => item.type === "text" ? item : ({
        type: "link", href: item.href, content: item.content,
    }));
}
function toEditorBlock(block) {
    if (block.type === "table" || block.type === "code" || block.type === "asset")
        return null;
    const children = [];
    for (const child of block.children) {
        const converted = toEditorBlock(child);
        if (!converted)
            return null;
        children.push(converted);
    }
    const common = { id: block.id, content: toEditorInline(block.content), children };
    switch (block.type) {
        case "heading":
            if (block.props.level === 1)
                return null;
            return { ...common, type: "heading", props: { level: block.props.level } };
        case "bulletListItem": return { ...common, type: "bulletListItem", props: {} };
        case "numberedListItem": return { ...common, type: "numberedListItem", props: {} };
        case "quote": return { ...common, type: "quote", props: {} };
        default: return { ...common, type: "paragraph", props: {} };
    }
}
export function parseArdenDocument(body) {
    const parsed = parseSemanticDocument(body);
    if (!parsed.ok)
        return { status: "invalid", message: parsed.message, blocks: errorBlocks() };
    const blocks = [];
    for (const block of parsed.document.blocks) {
        const converted = toEditorBlock(block);
        if (!converted)
            return { status: "invalid",
                message: "This Semantic Document contains a block that the current editor cannot display.",
                blocks: errorBlocks() };
        blocks.push(converted);
    }
    return { status: "ok", format: "arden-semantic-blocks-v1", blocks };
}
function stylesFromEditor(value) {
    if (typeof value !== "object" || value === null || Array.isArray(value))
        return {};
    const source = value;
    const styles = {};
    for (const key of ["bold", "italic", "underline", "strike", "code"]) {
        if (source[key] === true)
            styles[key] = true;
    }
    return styles;
}
function inlineFromEditor(value) {
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
        throw new Error("BlockNote produced invalid inline content.");
    }
    const item = value;
    if (item.type === "text" && typeof item.text === "string") {
        return [{ type: "text", text: item.text, styles: stylesFromEditor(item.styles) }];
    }
    if (item.type === "link" && typeof item.href === "string" && Array.isArray(item.content)) {
        const content = item.content.flatMap((child) => inlineFromEditor(child));
        if (content.some((child) => child.type !== "text"))
            throw new Error("Nested links are not supported.");
        return isAllowedSemanticLinkHref(item.href)
            ? [{ type: "link", href: item.href, content: content }] : content;
    }
    throw new Error("BlockNote produced unsupported inline content.");
}
function blockFromEditor(block) {
    if (!block.id)
        throw new Error("Every Semantic Document block requires a stable id.");
    const content = block.content.flatMap((item) => inlineFromEditor(item));
    const children = block.children.map(blockFromEditor);
    switch (block.type) {
        case "heading": return { id: block.id, type: "heading", props: { level: block.props.level }, content, children };
        case "bulletListItem": return { id: block.id, type: "bulletListItem", props: {}, content, children };
        case "numberedListItem": return { id: block.id, type: "numberedListItem", props: {}, content, children };
        case "quote": return { id: block.id, type: "quote", props: {}, content, children };
        default: return { id: block.id, type: "paragraph", props: {}, content, children };
    }
}
export function serializeArdenDocument(blocks) {
    return serializeSemanticDocument({ schemaVersion: 1, blocks: blocks.map(blockFromEditor) });
}
