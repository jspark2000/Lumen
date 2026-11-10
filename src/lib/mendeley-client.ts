import type { PaperSource } from "./types";
import { mendeleySourceId, type MendeleyReference } from "./mendeley-types";

// Mendeley files live in the cloud, so the PDF is downloaded once per open and
// kept in memory instead of being fetched again for every page range.
export async function loadMendeleySource(
  document: MendeleyReference,
  signal: AbortSignal,
): Promise<PaperSource> {
  const response = await fetch(`/api/mendeley/pdf?document=${encodeURIComponent(document.id)}`, {
    cache: "no-store",
    signal: AbortSignal.any([signal, AbortSignal.timeout(120000)]),
  });
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw new Error(typeof body.error === "string" ? body.error : "Mendeley PDF를 열 수 없습니다.");
  }
  const data = new Uint8Array(await response.arrayBuffer());
  signal.throwIfAborted();
  const name = `${document.title.replace(/[\\/:*?"<>|\x00-\x1f]/g, " ").trim().slice(0, 120) || document.id}.pdf`;
  return { id: mendeleySourceId(document), name, title: document.title, file: { data }, size: data.byteLength };
}
