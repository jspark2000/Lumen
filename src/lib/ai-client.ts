import type { AIMetrics } from "./ai-metrics";
const registeredDocuments = new WeakMap<NonNullable<AIRequest["retrievalSource"]>, string>();

import type { AIRequest } from "./types";
import { browserPerformancePolicy } from "./performance";

export async function askCodex(
  payload: AIRequest,
  signal: AbortSignal,
  onAnswer: (answer: string) => void,
  onStatus?: (message: string) => void,
  provider: { name: string; api: string } = { name: "Codex", api: "/api/codex" },
  onMetrics?: (metrics: AIMetrics) => void,
): Promise<string> {
  const started = performance.now();
  const requestId = crypto.randomUUID();
  const source = payload.retrievalSource;
  const documentId = source && registeredDocuments.get(source);
  let serializedMs = 0;
  const send = (cached: boolean) => {
    const start = performance.now();
    const body = JSON.stringify(cached ? { ...payload, retrievalSource: undefined, retrievalDocumentId: documentId } : payload);
    serializedMs += performance.now() - start;
    return fetch(provider.api, { method: "POST", headers: { "Content-Type": "application/json", "x-lumen-request-id": requestId }, body, signal });
  };
  let response = await send(Boolean(documentId));
  if (documentId && response.status === 409) {
    const error = await response.clone().json().catch(() => ({}));
    if (error.code === "DOCUMENT_CACHE_MISS") {
      if (source) registeredDocuments.delete(source);
      response = await send(false); // Cache misses are rejected before starting a model.
    }
  }
  const headersMs = performance.now() - started;
  let firstAnswerMs: number | undefined;
  let reported = false;
  const report = (metrics: AIMetrics) => {
    reported = true;
    const value = { ...metrics, requestId, stages: { ...metrics.stages, serializedMs, headersMs, ...(firstAnswerMs !== undefined ? { clientFirstAnswerMs: firstAnswerMs } : {}), clientElapsedMs: performance.now() - started } };
    onMetrics?.(value);
    if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent("lumen:ai-metrics", { detail: value }));
  };
  if (!response.ok) {
    const error = await response.json().catch(() => ({}));
    report({ requestId, provider: provider.name, mode: payload.mode, success: false });
    throw new Error(error.error || `요청에 실패했습니다 (${response.status}).`);
  }
  if (!response.body) throw new Error(`${provider.name} 응답을 읽을 수 없습니다.`);
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let answer = "";
  let completed = false;
  let delivered = "";
  let updateTimer: ReturnType<typeof setTimeout> | undefined;
  const interval = browserPerformancePolicy().streamInterval;
  const flush = () => {
    if (updateTimer) clearTimeout(updateTimer);
    updateTimer = undefined;
    if (signal.aborted || delivered === answer) return;
    delivered = answer;
    onAnswer(answer);
  };
  const publish = () => {
    // Display the first text immediately; batch subsequent Markdown renders.
    if (!delivered) flush();
    else if (!updateTimer) updateTimer = setTimeout(flush, Math.max(interval, Math.min(500, Math.floor(answer.length / 24))));
  };
  const abort = () => {
    void reader.cancel().catch(() => {});
  };
  signal.addEventListener("abort", abort, { once: true });
  const process = (line: string) => {
    signal.throwIfAborted();
    if (completed || !line.trim()) return;
    const event = JSON.parse(line);
    if (event.type === "document" && source && typeof event.id === "string") registeredDocuments.set(source, event.id);
    if (event.type === "metrics") report(event);
    if (event.type === "error") throw new Error(event.message);
    if (event.type === "status" && typeof event.message === "string") onStatus?.(event.message);
    if (
      (event.type === "delta" || event.type === "answer") &&
      typeof event.text === "string"
    ) {
      firstAnswerMs ??= performance.now() - started;
      answer = event.type === "delta" ? answer + event.text : event.text;
      publish();
    }
    if (event.type === "done") {
      completed = true;
      flush();
    }
  };
  try {
    while (true) {
      signal.throwIfAborted();
      const { value, done } = await reader.read();
      signal.throwIfAborted();
      buffer += decoder.decode(value, { stream: !done });
      const lines = buffer.split("\n");
      buffer = lines.pop() || "";
      for (const line of lines) process(line);
      if (done || completed) break;
    }
    if (buffer.trim()) process(buffer);
    if (!completed)
      throw new Error(`${provider.name} 연결이 중단되었습니다. 다시 시도해 주세요.`);
    if (!answer) throw new Error(`${provider.name}가 답변을 반환하지 않았습니다.`);
    return answer;
  } finally {
    if (!reported) report({ requestId, provider: provider.name, mode: payload.mode, success: completed, cancelled: signal.aborted });
    flush();
    signal.removeEventListener("abort", abort);
    await reader.cancel().catch(() => {});
  }
}
