import type { PaperSource } from "./types";
import { zoteroPdfUrl, zoteroSourceId, type ZoteroPdf } from "./zotero-types";

export async function loadZoteroSource(
  pdf: ZoteroPdf,
  signal: AbortSignal,
): Promise<PaperSource> {
  const url = zoteroPdfUrl(pdf);
  const response = await fetch(url, {
    method: "HEAD",
    cache: "no-store",
    signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]),
  });
  signal.throwIfAborted();
  if (!response.ok) {
    if (response.status === 409)
      throw new Error(
        "Zotero 라이브러리가 변경되었습니다. 목록을 새로고침해 주세요.",
      );
    if (response.status === 413)
      throw new Error("100MB 이하의 PDF만 열 수 있습니다.");
    if (response.status === 415)
      throw new Error("로컬 PDF 첨부 파일만 열 수 있습니다.");
    if (response.status === 503)
      throw new Error("Zotero를 실행하고 로컬 API를 활성화해 주세요.");
    throw new Error(
      "PDF를 열 수 없습니다. Zotero에서 파일이 로컬에 있는지 확인해 주세요.",
    );
  }
  return {
    id: zoteroSourceId(pdf),
    name: pdf.name,
    title: pdf.title,
    file: url,
    size: Number(response.headers.get("content-length")) || undefined,
  };
}
