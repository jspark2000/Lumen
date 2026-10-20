import type { PageTextBox } from "./page-layout";
import type { PaperData, PageData, Rect, TranslationBoundaryContext } from "./types";
import {
  markTranslationSource,
  translationVisuals,
} from "./translation-visuals";
import type { TranslationVisual } from "./types";

export const TRANSLATION_POLICY_VERSION = 4;
const BOUNDARY_LIMIT = 12000;

type TranslationPageSource = {
  number: number;
  text: string;
  lines?: PageTextBox[];
  visuals?: Rect[];
  captions?: Rect[];
};

const sectionHeading =
  /^(?:\d+(?:\.\d+)*\.?\s+\p{L}|Abstract$|Introduction$|References$|Acknowledg(?:e)?ments$|Appendix\b|초록$|서론$|요약$)/iu;
const caption = /^(?:Figure|Fig\.?|Table|그림|표)\s*(?:\d+|[IVX]+)/i;
const noteMarker = /^(?:[∗*†‡§¶]|\d{1,3}[.)]?\s+\p{L})/u;
const onlyNoteMarker = /^(?:[∗*†‡§¶]|\d{1,3})$/u;
const letters = /\p{L}/u;
const isEdge = (line: PageTextBox) => line.y < 0.09 || line.y > 0.9;
const edgeKey = (text: string) =>
  text.toLowerCase().replace(/\d+/g, "#").replace(/\s+/g, " ").trim();

function bodyHeight(lines: PageTextBox[]) {
  let candidates = lines.filter(
    (line) =>
      line.y > 0.1 &&
      line.y < 0.72 &&
      line.text.length > 25 &&
      line.width > 0.2,
  );
  if (!candidates.length)
    candidates = lines.filter(
      (line) => line.text.length > 15 && line.height > 0,
    );
  const heights = candidates.map((line) => line.height).sort((a, b) => a - b);
  return heights[Math.floor(heights.length / 2)] || 0.013;
}

function insideVisual(line: PageTextBox, visuals: Rect[]) {
  const x = line.x + line.width / 2,
    y = line.y + line.height / 2;
  return visuals.some(
    (rect) =>
      x >= rect.x &&
      x <= rect.x + rect.width &&
      y >= rect.y &&
      y <= rect.y + rect.height,
  );
}

// Remove only confident page furniture. The model uses the page image for
// ambiguous layouts; raw PDF text remains unchanged for search and Q&A.
export function extractTranslationBodies(
  pages: TranslationPageSource[],
): Map<number, string> {
  const repeated = new Map<string, Set<number>>();
  for (const page of pages) {
    for (const line of page.lines || []) {
      if (
        !isEdge(line) ||
        sectionHeading.test(line.text) ||
        caption.test(line.text)
      )
        continue;
      const key = edgeKey(line.text);
      if (!key) continue;
      if (!repeated.has(key)) repeated.set(key, new Set());
      repeated.get(key)!.add(page.number);
    }
  }

  return new Map(
    pages.map((page) => {
      if (!page.lines?.length) return [page.number, page.text];
      const lines = page.lines;
      const normal = bodyHeight(lines);
      const abstract =
        page.number === 1
          ? lines.findIndex((line) =>
              /^(?:Abstract|Summary|초록|요약|(?:1\.?\s+)?Introduction)$/i.test(
                line.text.trim(),
              ),
            )
          : -1;
      const kept: string[] = [];
      let note: { y: number; rightColumn: boolean } | null = null;
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        const text = line.text.trim();
        if (!text) continue;
        if (
          insideVisual(line, page.visuals || []) &&
          !caption.test(text) &&
          !insideVisual(line, page.captions || [])
        )
          continue;
        if (/^arXiv:/i.test(text)) continue;
        if (
          (line.y < 0.07 || line.y > 0.93) &&
          /^(?:\d{1,4}|[ivxlcdm]+)$/i.test(text) &&
          line.height >= normal * 0.94 &&
          !insideVisual(line, page.visuals || [])
        )
          continue;
        if (
          isEdge(line) &&
          !sectionHeading.test(text) &&
          !caption.test(text) &&
          !insideVisual(line, page.visuals || []) &&
          line.height <= normal * 1.2 &&
          (line.y < 0.09 || line.y > 0.95 || line.height < normal * 0.94) &&
          (repeated.get(edgeKey(text))?.size || 0) >= 2
        )
          continue;
        if (
          (line.y < 0.12 || line.y > 0.87) &&
          (line.height < normal * 0.94 || line.y < 0.07 || line.y > 0.95) &&
          /^(?:©|copyright\b|all rights reserved\b|preprint\b|(?:\d+(?:st|nd|rd|th)?\s+)?(?:conference|proceedings)\b)/i.test(
            text,
          )
        )
          continue;
        // Retain the actual paper title, but skip author/affiliation front matter.
        if (
          abstract >= 0 &&
          i < abstract &&
          !(line.y < 0.3 && line.height > normal * 1.4)
        )
          continue;

        const protectedContent =
          (sectionHeading.test(text) &&
            (!/^\d/.test(text) ||
              /^\d+(?:\.\d+)+\s/.test(text) ||
              line.height >= normal * 0.94)) ||
          caption.test(text) ||
          insideVisual(line, page.visuals || []);
        const small = line.height < normal * 0.94;
        const next = lines[i + 1];
        const markerWithNote =
          onlyNoteMarker.test(text) &&
          next &&
          letters.test(next.text) &&
          next.text.length > 12 &&
          next.height < normal * 0.94 &&
          Math.abs(next.y - line.y) < normal * 2;
        if (
          !protectedContent &&
          line.y > 0.6 &&
          small &&
          (noteMarker.test(text) || markerWithNote)
        ) {
          note = { y: line.y, rightColumn: line.x > 0.48 };
          continue;
        }
        if (note) {
          const sameColumn = note.rightColumn ? line.x >= 0.45 : line.x < 0.55;
          if (
            !protectedContent &&
            sameColumn &&
            small &&
            line.y >= note.y - normal &&
            line.y - note.y < 0.08
          ) {
            note.y = line.y;
            continue;
          }
          note = null;
        }
        kept.push(text);
      }
      return [page.number, kept.join("\n").slice(0, 50000)];
    }),
  );
}

function boundaryText(text: string, side: "start" | "end") {
  if (text.length <= BOUNDARY_LIMIT) return text;
  if (side === "start") {
    const head = text.slice(0, BOUNDARY_LIMIT);
    const lineEnd = head.lastIndexOf("\n");
    return lineEnd > 0 ? head.slice(0, lineEnd) : head;
  }
  const tail = text.slice(-BOUNDARY_LIMIT);
  const lineStart = tail.indexOf("\n");
  return lineStart >= 0 ? tail.slice(lineStart + 1) : tail;
}

export function buildTranslationPageText(page?: PageData) {
  return markTranslationSource(
    page ? (page.translationText ?? page.text) : "",
    translationVisuals(page?.figures || []),
  );
}

export function buildTranslationSource(
  data: PaperData,
  number: number,
): {
  pageText: string;
  context: string;
  translationContext: TranslationBoundaryContext;
  translationVisuals: TranslationVisual[];
} {
  const body = (page: number) => {
    const source = data.pages.find((item) => item.number === page);
    return source ? (source.translationText ?? source.text) : undefined;
  };
  const previous = body(number - 1),
    next = body(number + 1);
  const visuals = translationVisuals(
    data.pages.find((item) => item.number === number)?.figures || [],
  );
  return {
    pageText: buildTranslationPageText(data.pages.find(item => item.number === number)),
    context: "",
    translationVisuals: visuals,
    translationContext: {
      ...(previous?.trim()
        ? {
            previousPage: {
              page: number - 1,
              text: boundaryText(previous, "end"),
            },
          }
        : {}),
      ...(next?.trim()
        ? { nextPage: { page: number + 1, text: boundaryText(next, "start") } }
        : {}),
    },
  };
}
