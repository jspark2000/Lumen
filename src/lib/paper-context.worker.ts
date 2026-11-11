import { buildContext } from "./paper-context";
import { buildInitialRetrievalContext } from "./paper-retrieval";
import type { AIRequest, PaperData } from "./types";
let paper: PaperData;
const scope = globalThis as unknown as { onmessage: (event: MessageEvent) => void; postMessage: (value: unknown) => void };
scope.onmessage = ({ data }: MessageEvent<{ id: number; paper?: PaperData; page: number; question: string; history: AIRequest["history"]; retrieval: boolean }>) => {
  try {
    if (data.paper) { paper = data.paper; return; }
    const text = (data.retrieval ? buildInitialRetrievalContext : buildContext)(paper, data.page, data.question, data.history);
    scope.postMessage({ id: data.id, text });
  } catch { scope.postMessage({ id: data.id, error: "논문 검색 문맥을 준비하지 못했습니다." }); }
};
