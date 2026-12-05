import { useEffect, useState } from "react";
import { localPdfCorrectionAvailable } from "./localPdfCorrectionAvailability";

const sdkLoaderPath = "/_arden-pdf-editor/webviewer.esm.js";
const sdkConfigPath = "/_arden-pdf-editor/config.json";
let cachedProbe: Promise<boolean> | null = null;

export function resetPdfCorrectionProbeCache() {
  cachedProbe = null;
}

export function probeServedPdfCorrection(fetcher: typeof fetch = fetch): Promise<boolean> {
  if (cachedProbe) return cachedProbe;
  const attempt = fetcher(sdkLoaderPath, { method: "HEAD", cache: "no-store" })
    .then(response => {
      if (response.status >= 500) {
        if (cachedProbe === attempt) cachedProbe = null;
        return false;
      }
      return response.ok && /(?:^|\b)(?:text|application)\/javascript\b/i.test(response.headers.get("content-type") ?? "");
    })
    .catch(() => {
      if (cachedProbe === attempt) cachedProbe = null;
      return false;
    });
  cachedProbe = attempt;
  return attempt;
}

export async function loadPdfEditorLicenseKey(fetcher: typeof fetch = fetch): Promise<string | undefined> {
  try {
    const response = await fetcher(sdkConfigPath, { cache: "no-store" });
    if (!response.ok) return undefined;
    const data: unknown = await response.json();
    if (!data || typeof data !== "object" || Array.isArray(data) || !("licenseKey" in data)) return undefined;
    const key = (data as { licenseKey?: unknown }).licenseKey;
    return typeof key === "string" && key.trim() ? key.trim() : undefined;
  } catch {
    return undefined;
  }
}

export function usePdfCorrectionAvailable(enabled: boolean): boolean {
  const [served, setServed] = useState(false);
  useEffect(() => {
    if (!enabled || localPdfCorrectionAvailable || typeof fetch !== "function") return;
    let cancelled = false;
    void probeServedPdfCorrection().then(available => {
      if (!cancelled) setServed(available);
    });
    return () => { cancelled = true; };
  }, [enabled]);
  return localPdfCorrectionAvailable || (enabled && served);
}
