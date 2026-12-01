export async function runEditorClipboard(action, platform, signal, restoreTarget, pasteText) {
    if (action === "paste" && platform === "web") {
        const text = await navigator.clipboard.readText();
        if (text && !signal.aborted && restoreTarget())
            pasteText(text);
        return;
    }
    if (signal.aborted || !restoreTarget())
        return;
    if (action === "paste") {
        const bridge = window.ardenDesktop;
        if (!bridge?.pasteIntoEditor)
            throw new Error("Desktop paste unavailable");
        await bridge.pasteIntoEditor();
        return;
    }
    // Native cut/copy preserve the editor's clipboard format and undo history.
    if (!document.execCommand(action))
        throw new Error("Clipboard command unavailable");
}
