import { useEffect } from "react";
import tippy from "tippy.js";
const tooltipSelector = "[data-tooltip], .react-flow__controls button[title]";
function tooltipAnchor(target) {
    return target instanceof Element ? target.closest(tooltipSelector) ?? null : null;
}
function tooltipText(anchor) {
    // React Flow supplies native titles for its built-in zoom and fit buttons.
    const nativeTitle = anchor.matches(".react-flow__controls button") && anchor.getAttribute("title");
    if (nativeTitle) {
        anchor.setAttribute("data-tooltip", nativeTitle);
        anchor.removeAttribute("title");
    }
    return anchor.dataset.tooltip?.trim();
}
/** One tooltip at a time for all screens and dynamically mounted controls. */
export function TooltipLayer() {
    useEffect(() => {
        let anchor = null;
        let instance = null;
        let timer;
        const clearTimer = () => window.clearTimeout(timer);
        const dismiss = () => {
            clearTimer();
            observer.disconnect();
            instance?.destroy();
            instance = null;
            anchor = null;
        };
        const observer = new MutationObserver(() => {
            if (!anchor?.isConnected || anchor.matches('[aria-expanded="true"][aria-haspopup]')) {
                dismiss();
                return;
            }
            const content = tooltipText(anchor);
            if (!content)
                dismiss();
            else if (instance && content !== instance.props.content)
                instance.setContent(content);
        });
        const activate = (next, delay) => {
            if (anchor === next && instance) {
                clearTimer();
                return;
            }
            dismiss();
            if (!tooltipText(next) || next.matches('[aria-expanded="true"][aria-haspopup]'))
                return;
            anchor = next;
            timer = window.setTimeout(() => {
                const content = tooltipText(next);
                if (!next.isConnected || !content || next.matches('[aria-expanded="true"][aria-haspopup]')) {
                    dismiss();
                    return;
                }
                // Native disabled buttons can still explain why an action is unavailable.
                const reference = next.matches(":disabled") ? document.createElement("span") : next;
                const container = next.closest('dialog[open], [popover]')
                    ?? next.closest(".arden-app-shell") ?? document.body;
                instance = tippy(reference, {
                    theme: "arden", content, trigger: "manual", duration: 0, touch: false,
                    interactive: true, aria: { content: "describedby", expanded: false },
                    appendTo: container, ignoreAttributes: true, maxWidth: 320, zIndex: 1100,
                    popperOptions: { strategy: "fixed" }, offset: [0, 6],
                    ...(reference !== next && { getReferenceClientRect: Object.assign(() => next.getBoundingClientRect(), { contextElement: next }) }),
                });
                instance.show();
                observer.observe(document.body, { childList: true, subtree: true });
                observer.observe(next, { attributes: true, attributeFilter: ["data-tooltip", "aria-expanded", "title"] });
            }, delay);
        };
        const contains = (target) => target instanceof Node
            && (anchor?.contains(target) || instance?.popper.contains(target));
        const pointerOver = (event) => {
            if (event.pointerType === "touch")
                return;
            if (event.target instanceof Node && instance?.popper.contains(event.target)) {
                clearTimer();
                return;
            }
            const next = tooltipAnchor(event.target);
            if (next && next !== tooltipAnchor(event.relatedTarget))
                activate(next, 300);
        };
        const pointerOut = (event) => {
            if (!contains(event.target) || contains(event.relatedTarget))
                return;
            clearTimer();
            if (!instance)
                dismiss();
            else
                timer = window.setTimeout(dismiss, 150);
        };
        const focusIn = (event) => {
            if (event.target instanceof Element && event.target.matches(":focus-visible")) {
                const next = tooltipAnchor(event.target);
                if (next)
                    activate(next, 0);
            }
        };
        const focusOut = (event) => { if (contains(event.target) && !contains(event.relatedTarget))
            dismiss(); };
        const keyDown = (event) => { if (event.key === "Escape")
            dismiss(); };
        document.addEventListener("pointerover", pointerOver, true);
        document.addEventListener("pointerout", pointerOut, true);
        document.addEventListener("pointerdown", dismiss, true);
        document.addEventListener("focusin", focusIn);
        document.addEventListener("focusout", focusOut);
        document.addEventListener("keydown", keyDown, true);
        window.addEventListener("blur", dismiss);
        return () => {
            dismiss();
            document.removeEventListener("pointerover", pointerOver, true);
            document.removeEventListener("pointerout", pointerOut, true);
            document.removeEventListener("pointerdown", dismiss, true);
            document.removeEventListener("focusin", focusIn);
            document.removeEventListener("focusout", focusOut);
            document.removeEventListener("keydown", keyDown, true);
            window.removeEventListener("blur", dismiss);
        };
    }, []);
    return null;
}
