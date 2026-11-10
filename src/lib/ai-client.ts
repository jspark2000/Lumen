import type { AIRequest } from "./types";
import { browserPerformancePolicy } from "./performance";

export async function askCodex(
  payload: AIRequest,
  signal: AbortSignal,
  onAnswer: (answer: string) => void,
  onStatus?: (message: string) => void,
  provider: { name: string; api: string } = { name: "Codex", api: "/api/codex" },
): Promise<string> {
  const response = await fetch(provider.api, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    signal,
  });
  if (!response.ok) {
    const error = await response.json().catch(() => ({}));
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
    else if (!updateTimer) updateTimer = setTimeout(flush, interval);
  };
  const abort = () => {
    void reader.cancel().catch(() => {});
  };
  signal.addEventListener("abort", abort, { once: true });
  const process = (line: string) => {
    signal.throwIfAborted();
    if (completed || !line.trim()) return;
    const event = JSON.parse(line);
    if (event.type === "error") throw new Error(event.message);
    if (event.type === "status" && typeof event.message === "string") onStatus?.(event.message);
    if (
      (event.type === "delta" || event.type === "answer") &&
      typeof event.text === "string"
    ) {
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
    flush();
    signal.removeEventListener("abort", abort);
    await reader.cancel().catch(() => {});
  }
}
