declare const __ARDEN_LOCAL_PDF_CORRECTION__: boolean;

export const localPdfCorrectionAvailable = typeof __ARDEN_LOCAL_PDF_CORRECTION__ !== "undefined"
  && __ARDEN_LOCAL_PDF_CORRECTION__;
