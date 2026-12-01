import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useEffect, useState } from "react";
import { PdfDocument, PdfViewer, usePdfObjectUrl } from "../knowledge/PdfDocument";
/** The browser viewer without its own toolbar (download, print), as in the governed reader. */
function ViewOnlyPdf({ base64, title }) {
    const url = usePdfObjectUrl(base64);
    return url ? _jsx("div", { className: "knowledge-pdf-document", children: _jsx(PdfViewer, { url: url, title: title, readerChrome: true }) })
        : _jsx("p", { role: "status", children: "Preparing PDF preview\u2026" });
}
/**
 * Decision 0034 (spec F03-FILE): an original PDF kept in Private, opened in the PDF viewer. The file is read
 * only when the item opens, and again after it is replaced (`revision`).
 */
export function PrivatePdfView({ itemId, title, revision, heading, toolbar, loadPdf, allowDownload = true, notice }) {
    const [load, setLoad] = useState({ state: "loading" });
    const [attempt, setAttempt] = useState(0);
    useEffect(() => {
        let active = true;
        setLoad({ state: "loading" });
        loadPdf(itemId).then((base64) => { if (active)
            setLoad({ state: "ready", base64 }); }, (cause) => {
            if (active)
                setLoad({ state: "error", message: cause instanceof Error && cause.message ? cause.message : "The PDF couldn’t be opened." });
        });
        return () => { active = false; };
    }, [itemId, revision, attempt, loadPdf]);
    return _jsxs("section", { className: "pn-page pn-pdf-page", "aria-label": title, children: [_jsx("div", { className: "pn-page-toolbar", children: toolbar }), _jsxs("div", { className: "pn-page-body pn-pdf-body", children: [_jsx("div", { className: "pn-page-heading", children: heading }), notice, load.state === "loading" && _jsx("p", { className: "island-meta", role: "status", children: "Opening the PDF\u2026" }), load.state === "error" && _jsxs("p", { className: "admin-feedback is-error", role: "alert", children: [load.message, " ", _jsx("button", { type: "button", className: "pn-link-button", onClick: () => setAttempt((value) => value + 1), children: "Try again" })] }), load.state === "ready" && (allowDownload ? _jsx(PdfDocument, { base64: load.base64, title: title })
                        : _jsx(ViewOnlyPdf, { base64: load.base64, title: title }))] })] });
}
