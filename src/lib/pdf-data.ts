import type { PDFDocumentProxy, PDFPageProxy, OPS } from "pdfjs-dist";
import type { PdfAnalysis } from "./pdf-analysis-protocol";
import type { PageAnalysis } from "./pdf-analysis";
import { readDrawingGeometry } from "./pdf-drawing-geometry";
import type { OutlineItem, PageData, PaperData } from "./types";

async function analyzeProxyPage(
  page: PDFPageProxy,
  number: number,
  analysis: PdfAnalysis,
  isCancelled: () => boolean,
  ops?: typeof OPS,
): Promise<void> {
  if (isCancelled()) return;
  const viewport = page.getViewport({ scale: 1 });
  const content = await page.getTextContent();
  if (isCancelled()) return;
  const hasFigures = await analysis.page({
    number,
    viewport: {
      width: viewport.width,
      height: viewport.height,
      transform: viewport.transform,
    },
    items: content.items,
  });
  if (!hasFigures || !ops || isCancelled()) return;
  const geometry = await readDrawingGeometry(page, ops, isCancelled);
  if (geometry && !isCancelled()) await analysis.visuals(number, geometry);
}

export async function extractPage(
  page: PDFPageProxy,
  number: number,
  ops?: typeof OPS,
): Promise<PageAnalysis> {
  const { PdfAnalysisSession, createInlinePdfAnalysis } = await import(
    "./pdf-analysis"
  );
  const session = new PdfAnalysisSession();
  const analysis = createInlinePdfAnalysis(session);
  try {
    await analyzeProxyPage(page, number, analysis, () => false, ops);
    return session.getPage(number);
  } finally {
    analysis.dispose();
  }
}

export async function extractPaper(
  pdf: PDFDocumentProxy,
  fallback: string,
  isCancelled: () => boolean,
  ops?: typeof OPS,
  options: {
    concurrency?: number;
    cleanupPage?: (number: number) => boolean;
    analysis?: PdfAnalysis;
  } = {},
): Promise<PaperData | null> {
  const analysis =
    options.analysis ||
    (await import("./pdf-analysis")).createInlinePdfAnalysis();
  try {
    if (isCancelled()) return null;
    let title = "";
    const metadata = await pdf.getMetadata().catch(() => null);
    const info = metadata?.info as { Title?: string } | undefined;
    if (info?.Title && !/untitled|\.pdf$|Microsoft Word/i.test(info.Title))
      title = info.Title;
    const concurrency = Math.max(
      1,
      Math.min(4, Math.floor(options.concurrency || 2)),
    );
    for (let start = 1; start <= pdf.numPages; start += concurrency) {
      if (isCancelled()) return null;
      await Promise.all(
        Array.from(
          { length: Math.min(concurrency, pdf.numPages - start + 1) },
          async (_, offset) => {
            const number = start + offset;
            const page = await pdf.getPage(number);
            try {
              await analyzeProxyPage(page, number, analysis, isCancelled, ops);
            } finally {
              if (options.cleanupPage?.(number)) page.cleanup();
            }
          },
        ),
      );
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }
    if (isCancelled()) return null;
    const { pages, headings, title: inferredTitle } = await analysis.finish();
    if (isCancelled()) return null;
    title ||= inferredTitle;
    const native = await pdf.getOutline().catch(() => null);
    const outline: OutlineItem[] = [];
    type NativeItem = NonNullable<typeof native>[number];
    const visit = async (items: NativeItem[], level = 0) => {
      for (const item of items) {
        if (isCancelled()) return;
        try {
          const dest =
            typeof item.dest === "string"
              ? await pdf.getDestination(item.dest)
              : item.dest;
          if (dest) {
            const pageIndex =
              typeof dest[0] === "number"
                ? dest[0]
                : await pdf.getPageIndex(dest[0]);
            outline.push({ title: item.title, page: pageIndex + 1, level });
          }
        } catch {
          /* A broken PDF bookmark should not prevent reading. */
        }
        if (item.items?.length) await visit(item.items, level + 1);
      }
    };
    if (native) await visit(native);
    if (isCancelled()) return null;
    return {
      title: title || fallback.replace(/\.pdf$/i, ""),
      pages,
      outline: outline.length
        ? outline
        : headings.filter(
            (item, i, all) =>
              all.findIndex((other) => other.title === item.title) === i,
          ),
    };
  } finally {
    analysis.dispose();
  }
}

const contextCache = new WeakMap<PaperData, string>();

export function buildContext(
  data: PaperData,
  page: number,
  query = "",
): string {
  const cached = contextCache.get(data);
  if (cached !== undefined) return cached;
  const fullLength = data.pages.reduce(
    (length, item) =>
      length + item.text.length + `[p. ${item.number}]\n`.length + 2,
    -2,
  );
  if (fullLength <= 150000) {
    const all = data.pages
      .map((item) => `[p. ${item.number}]\n${item.text}`)
      .join("\n\n");
    contextCache.set(data, all);
    return all;
  }
  // Never concatenate an entire long paper just to find it exceeds the limit.
  // Normalize each page once, and count matches without temporary split arrays.
  const terms = new Map<string, number>();
  for (const term of query.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) || [])
    terms.set(term, (terms.get(term) || 0) + 1);
  const ranked = data.pages
    .map((item) => {
      let matches = 0;
      const normalized = terms.size ? item.text.toLowerCase() : "";
      for (const [term, weight] of terms) {
        let index = normalized.indexOf(term);
        while (index !== -1) {
          matches += weight;
          index = normalized.indexOf(term, index + term.length);
        }
      }
      return {
        item,
        score:
          (item.number === page ? 100000 : 0) +
          (Math.abs(item.number - page) <= 1 ? 10000 : 0) +
          (item.number <= 2 ? 5000 : 0) +
          matches,
      };
    })
    .sort((a, b) => b.score - a.score);
  const selected: PageData[] = [];
  let length = 0;
  for (const { item } of ranked) {
    if (length + item.text.length + 50 > 150000) continue;
    selected.push(item);
    length += item.text.length + 50;
  }
  return selected
    .sort((a, b) => a.number - b.number)
    .map((item) => `[p. ${item.number}]\n${item.text}`)
    .join("\n\n");
}
