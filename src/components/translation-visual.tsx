"use client";
import { cn } from "@/lib/utils";

import {
  createContext,
  memo,
  useContext,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import type { PDFPageProxy } from "pdfjs-dist";
import type { Figure } from "@/lib/types";
import { LoaderCircle } from "lucide-react";

export const PdfVisualContext = createContext<{
  getPage: (number: number) => Promise<PDFPageProxy>;
  releasePage: (page: PDFPageProxy, number: number) => void;
  pixels: number;
  runRender: (task: () => Promise<void>) => Promise<void>;
} | null>(null);

function TranslationVisual({
  figure,
  relativeWidth,
  wide,
}: {
  figure: Figure;
  relativeWidth: number;
  wide: boolean;
}) {
  const context = useContext(PdfVisualContext);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "error">(
    "loading",
  );

  useEffect(() => {
    if (!context || !figure.rect) return;
    const canvas = canvasRef.current!;
    let cancelled = false;
    let task: ReturnType<PDFPageProxy["render"]> | undefined;
    let page: PDFPageProxy | undefined;
    void (async () => {
      try {
        const loaded = await context.getPage(figure.page);
        page = loaded;
        if (cancelled) return;
        setStatus("loading");
        await context.runRender(async () => {
          if (cancelled) return;
          const base = loaded.getViewport({ scale: 1 });
          const rect = figure.rect!;
          const cropWidth = base.width * rect.width;
          const cropHeight = base.height * rect.height;
          const scale = Math.min(
            2,
            1200 / cropWidth,
            Math.sqrt(context.pixels / Math.max(1, cropWidth * cropHeight)),
          );
          const viewport = loaded.getViewport({ scale });
          canvas.width = Math.max(1, Math.ceil(cropWidth * scale));
          canvas.height = Math.max(1, Math.ceil(cropHeight * scale));
          task = loaded.render({
            canvas,
            viewport,
            transform: [
              1,
              0,
              0,
              1,
              -rect.x * viewport.width,
              -rect.y * viewport.height,
            ],
          });
          await task.promise;
        });
        if (!cancelled) setStatus("ready");
      } catch {
        if (!cancelled) setStatus("error");
      } finally {
        if (page) context.releasePage(page, figure.page);
      }
    })();
    return () => {
      cancelled = true;
      task?.cancel();
      canvas.width = 0;
      canvas.height = 0;
    };
  }, [context, figure]);

  return (
    <span
      className={cn(
        "translation-visual block relative w-full min-h-6 break-inside-avoid break-after-avoid mt-[0.8em] mr-auto mb-[0.4em] ml-auto",
        "[&_canvas]:block [&_canvas]:w-full [&_canvas]:h-auto",
      )}
      data-translation-visual={figure.id}
      data-visual-status={status}
      data-wide={wide || undefined}
      style={{ width: `${relativeWidth * 100}%` } as CSSProperties}
      role="img"
      aria-label={`원본 ${figure.label}`}
    >
      <canvas ref={canvasRef} aria-hidden="true" />
      {status === "loading" && (
        <span className="translation-visual-loading absolute inset-0 grid place-items-center text-[#85888e]">
          <LoaderCircle size={16} className="spin animate-reader-spin" />
        </span>
      )}
      {status === "error" && (
        <span className="translation-visual-error block text-[#50535a] text-center text-[0.9em]">
          {figure.label} 원본을 표시할 수 없습니다.
        </span>
      )}
    </span>
  );
}

export default memo(TranslationVisual);
