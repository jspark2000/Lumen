import type { PageData } from "./types";
import type { PaperAnalysis } from "./pdf-analysis";
import type {
  AnalysisRequest,
  AnalysisResponse,
  AnalysisTask,
  PdfAnalysis,
} from "./pdf-analysis-protocol";

// Each document owns its worker. Termination also interrupts synchronous work.
export function createWorkerPdfAnalysis(signal: AbortSignal): PdfAnalysis {
  signal.throwIfAborted();
  const worker = new Worker(new URL("./pdf-analysis.worker.ts", import.meta.url), {
    type: "module",
    name: "lumen-pdf-analysis",
  });
  const pending = new Map<
    number,
    {
      resolve: (value: boolean | PaperAnalysis | PageData | undefined) => void;
      reject: (error: Error) => void;
    }
  >();
  let sequence = 0;
  let stopped: Error | undefined;
  const stop = (error: Error) => {
    if (stopped) return;
    stopped = error;
    worker.terminate();
    signal.removeEventListener("abort", abort);
    for (const request of pending.values()) request.reject(error);
    pending.clear();
  };
  const abort = () => stop(new DOMException("PDF analysis cancelled", "AbortError"));
  signal.addEventListener("abort", abort, { once: true });
  worker.onmessage = ({ data }: MessageEvent<AnalysisResponse>) => {
    const request = pending.get(data.id);
    if (!request) return;
    pending.delete(data.id);
    if ("error" in data) request.reject(new Error(data.error));
    else request.resolve(data.result);
  };
  worker.onerror = (event) => {
    event.preventDefault();
    stop(new Error(event.message || "PDF analysis worker failed"));
  };
  worker.onmessageerror = () => stop(new Error("Invalid PDF analysis response"));

  function request<T extends boolean | PaperAnalysis | PageData | undefined>(
    task: AnalysisTask,
    transfer: Transferable[] = [],
  ): Promise<T> {
    if (stopped) return Promise.reject(stopped);
    return new Promise((resolve, reject) => {
      const id = ++sequence;
      pending.set(id, { resolve: (value) => resolve(value as T), reject });
      try {
        worker.postMessage({ ...task, id } satisfies AnalysisRequest, transfer);
      } catch (error) {
        stop(error instanceof Error ? error : new Error(String(error)));
      }
    });
  }
  return {
    page: (input) => request<boolean>({ type: "page", input }),
    visuals: (number, geometry) =>
      request<undefined>({ type: "visuals", number, geometry }, [geometry.buffer])
        .then(() => {}),
    preview: (number) => request<PageData>({ type: "preview", number }),
    finish: () => request<PaperAnalysis>({ type: "finish" }),
    dispose: () => stop(new DOMException("PDF analysis finished", "AbortError")),
  };
}
