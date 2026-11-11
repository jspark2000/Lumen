import type { PDFDocumentProxy, PDFPageProxy, OPS } from "pdfjs-dist";
import type { PdfAnalysis } from "./pdf-analysis-protocol";
import type { PageAnalysis } from "./pdf-analysis";
import { readDrawingGeometry } from "./pdf-drawing-geometry";
import type { OutlineItem, PaperData, PageData } from "./types";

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
    priorityPage?: () => number;
    onPage?: (page: PageData) => void;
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
    const remaining = new Set(Array.from({ length: pdf.numPages }, (_, i) => i + 1));
    let ordered: number[] = [];
    let lastPriority = NaN;
    while (remaining.size) {
      if (isCancelled()) return null;
      const priority = options.priorityPage?.() || 1;
      if (priority !== lastPriority) {
        ordered = [...remaining].sort((a, b) => Math.abs(b - priority) - Math.abs(a - priority));
        lastPriority = priority;
      }
      const batch = Array.from({ length: Math.min(concurrency, ordered.length) }, () => ordered.pop()!);
      batch.forEach(number => remaining.delete(number));
      await Promise.all(
        batch.map(async (number) => {
            const page = await pdf.getPage(number);
            try {
              await analyzeProxyPage(page, number, analysis, isCancelled, ops);
              if (!isCancelled() && options.onPage && analysis.preview) options.onPage(await analysis.preview(number));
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
      complete: true,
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

export { buildContext } from "./paper-context";
