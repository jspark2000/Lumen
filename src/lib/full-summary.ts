import type { PaperData } from "./types";

export const FULL_SUMMARY_MAX_CHARS = 2_000_000;

export function buildFullSummaryContext(data: PaperData): string {
  if (data.complete === false) throw new Error("전체 요약은 모든 페이지 분석이 끝난 뒤 사용할 수 있습니다.");
  if (!data.pages.some((page) => page.text.trim()))
    throw new Error("요약할 본문을 추출하지 못했습니다.");
  const context = data.pages.map((page) => `[p. ${page.number}]\n${page.text}`).join("\n\n");
  if (context.length > FULL_SUMMARY_MAX_CHARS)
    throw new Error("논문 전문이 전체 요약의 전송 한도(200만 자)를 초과합니다. 일반 채팅에서 범위를 나누어 질문해 주세요.");
  return context;
}
