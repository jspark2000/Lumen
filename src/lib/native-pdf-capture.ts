import type { PDFDocumentProxy } from "pdfjs-dist";
import type { Rect } from "./types";

export type NativeCaptureResult = {
  image: string;
  width: number;
  height: number;
  elapsedMs: number;
  scaled: boolean;
};
export type NativePdfBridge = {
  version: number;
  engine: string;
  open: (bytes: Uint8Array) => Promise<string>;
  capture: (token: string, request: { page: number; width: number; height: number; rect?: Rect }) => Promise<NativeCaptureResult>;
  close: (token: string) => Promise<void>;
};
declare global {
  interface Window { lumenNativePdf?: NativePdfBridge }
}

export function createNativePdfCapture(pdf: PDFDocumentProxy) {
  const bridge = typeof window === "undefined" ? undefined : window.lumenNativePdf;
  if (bridge?.version !== 1) return null;
  let registration: Promise<string> | undefined;
  let disposed = false;
  let failed = false;
  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    void registration?.then((token) => bridge.close(token)).catch(() => {});
  };
  return {
    async capture(page: number, width: number, height: number, rect?: Rect): Promise<string | null> {
      if (disposed) throw new DOMException("PDF closed", "AbortError");
      if (failed) return null;
      try {
        registration ||= pdf.getData().then((bytes) => {
          if (disposed) throw new DOMException("PDF closed", "AbortError");
          return bridge.open(bytes);
        });
        const token = await registration;
        if (disposed) throw new DOMException("PDF closed", "AbortError");
        const result = await bridge.capture(token, { page, width, height, ...(rect ? { rect } : {}) });
        if (disposed) throw new DOMException("PDF closed", "AbortError");
        if (!result.image.startsWith("data:image/jpeg;base64,")) throw new Error("Invalid native capture");
        return result.image;
      } catch (error) {
        if (disposed) throw new DOMException("PDF closed", "AbortError");
        failed = true;
        release();
        // Unsupported/encrypted PDFs and helper failures keep the reader usable.
        console.warn("Native PDF capture unavailable; using PDF.js", error instanceof Error ? error.message : "");
        return null;
      }
    },
    dispose() { disposed = true; release(); },
  };
}
