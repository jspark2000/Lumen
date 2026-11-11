import type { AIRequest, PaperData } from "./types";

export function createPaperContextClient(data: PaperData) {
  const worker = new Worker(new URL("./paper-context.worker.ts", import.meta.url), { type: "module", name: "lumen-paper-search" });
  let sequence = 0;
  let stopped = false;
  const pending = new Map<number, { resolve: (text: string) => void; reject: (error: Error) => void }>();
  const dispose = () => {
    stopped = true;
    worker.terminate();
    for (const request of pending.values()) request.reject(new DOMException("문서 검색이 취소되었습니다.", "AbortError"));
    pending.clear();
  };
  worker.onerror = dispose;
  worker.onmessageerror = dispose;
  worker.onmessage = ({ data }) => {
    const request = pending.get(data.id);
    pending.delete(data.id);
    if (data.error) request?.reject(new Error(data.error));
    else request?.resolve(data.text);
  };
  // Keep geometry and image data out of the search worker.
  worker.postMessage({ paper: { title: data.title, outline: data.outline, pages: data.pages.map(({ number, text }) => ({ number, text })) } });
  return {
    context(page: number, question: string, history: AIRequest["history"], retrieval: boolean) {
      if (stopped) return Promise.reject(new Error("논문 검색 작업이 종료되었습니다. 논문을 다시 열어 주세요."));
      const id = ++sequence;
      return new Promise<string>((resolve, reject) => {
        pending.set(id, { resolve, reject });
        worker.postMessage({ id, page, question, history, retrieval });
      });
    },
    dispose,
  };
}
