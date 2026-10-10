import type { PDFDocumentProxy, PDFPageProxy, OPS } from "pdfjs-dist";
import { detectVisualBounds } from "./visual-bounds";
import { inferPageLayout } from "./page-layout";
import type { PageTextBox } from "./page-layout";
import { extractTranslationBodies } from "./translation-source";
import type { TextItem } from "pdfjs-dist/types/src/display/api";
import type { Figure, OutlineItem, PageData, PaperData } from "./types";

type Line = {
  text: string;
  x: number;
  y: number;
  height: number;
  width: number;
};

function getLines(items: TextItem[], page: PDFPageProxy): Line[] {
  const viewport = page.getViewport({ scale: 1 });
  const lines: Line[] = [];
  for (const item of items) {
    if (!item.str.trim()) continue;
    const [x, y] = viewport.convertToViewportPoint(
      item.transform[4],
      item.transform[5],
    );
    const height = Math.max(
      item.height,
      Math.hypot(item.transform[2], item.transform[3]),
    );
    const previous = lines.at(-1);
    if (
      previous &&
      Math.abs(previous.y - y) < 3 &&
      x >= previous.x &&
      x - (previous.x + previous.width) < 35
    ) {
      previous.text +=
        (x > previous.x + previous.width + 1 ? " " : "") + item.str;
      previous.width = x + item.width - previous.x;
      previous.height = Math.max(previous.height, height);
    } else
      lines.push({ text: item.str.trim(), x, y, height, width: item.width });
  }
  return lines;
}

export async function extractPage(
  page: PDFPageProxy,
  number: number,
  ops?: typeof OPS,
): Promise<{
  data: PageData;
  headings: OutlineItem[];
  title: string;
  lines: PageTextBox[];
}> {
  const viewport = page.getViewport({ scale: 1 });
  const content = await page.getTextContent();
  const items = content.items.filter((item): item is TextItem => "str" in item);
  const lines = getLines(items, page);
  const figures: Figure[] = [];
  const headings: OutlineItem[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const match = /^(Figure|Fig\.?|Table)\s*(\d+[a-z]?|[IVX]+)\s*[:.]/i.exec(
      line.text,
    );
    if (match) {
      const kind = /^table$/i.test(match[1]) ? "table" : "figure";
      let caption = line.text;
      const captionLines = [line];
      for (let j = i + 1; j < Math.min(i + 6, lines.length); j++) {
        const next = lines[j];
        if (
          next.y - lines[j - 1].y > 19 ||
          next.y < line.y ||
          Math.abs(next.x - line.x) > 50 ||
          /^(Figure|Table|\d+\s+[A-Z])/.test(next.text)
        )
          break;
        caption += " " + next.text;
        captionLines.push(next);
      }
      const label = `${kind === "table" ? "Table" : "Figure"} ${match[2]}`;
      if (!figures.some((figure) => figure.label === label))
        figures.push({
          id: `${number}-${kind}-${match[2]}`,
          kind,
          label,
          caption,
          page: number,
          y: Math.max(0, (line.y - line.height) / viewport.height),
          captionRect: {
            x: Math.min(...captionLines.map((item) => item.x)) / viewport.width,
            y:
              Math.min(...captionLines.map((item) => item.y - item.height)) /
              viewport.height,
            width:
              (Math.max(...captionLines.map((item) => item.x + item.width)) -
                Math.min(...captionLines.map((item) => item.x))) /
              viewport.width,
            height:
              (Math.max(...captionLines.map((item) => item.y)) -
                Math.min(...captionLines.map((item) => item.y - item.height))) /
              viewport.height,
          },
        });
    }
    const heading = /^(\d+(?:\.\d+)*)\s+([A-Z][A-Za-z0-9 ,:&()/-]{2,80})$/.exec(
      line.text,
    );
    if (heading && line.height >= 9 && line.text.length < 90)
      headings.push({
        title: line.text,
        page: number,
        level: heading[1].split(".").length - 1,
      });
    else if (
      /^(Abstract|References|Acknowledgments|Acknowledgements|Appendix(?:\s+[A-Z])?)$/.test(
        line.text,
      )
    )
      headings.push({ title: line.text, page: number, level: 0 });
  }
  if (figures.length && ops) {
    const bounds = await detectVisualBounds(page, figures, ops).catch(
      () => new Map(),
    );
    for (const figure of figures) {
      figure.rect = bounds.get(figure.id);
      const rect = figure.rect,
        caption = figure.captionRect;
      if (!rect || !caption) continue;
      // Remove caption overlap introduced by the drawing-boundary padding.
      const bottom = rect.y + rect.height;
      if (rect.y < caption.y && bottom > caption.y)
        rect.height = Math.max(0, caption.y - rect.y - 1 / viewport.height);
      else if (
        rect.y < caption.y + caption.height &&
        bottom > caption.y + caption.height
      ) {
        rect.y = caption.y + caption.height + 1 / viewport.height;
        rect.height = bottom - rect.y;
      }
      if (rect.height <= 0) figure.rect = undefined;
    }
  }
  const titleLines =
    number === 1
      ? lines.filter(
          (line) =>
            line.y < viewport.height * 0.38 &&
            line.height > 16 &&
            !/arXiv|preprint/i.test(line.text),
        )
      : [];
  return {
    data: {
      number,
      text: lines
        .map((line) => line.text)
        .join("\n")
        .slice(0, 50000),
      width: viewport.width,
      height: viewport.height,
      figures,
      layout: inferPageLayout(
        items
          .filter(
            (item) =>
              Math.abs(item.transform[1]) <= Math.abs(item.transform[0]) * 0.15,
          )
          .map((item) => {
            const [x, y] = viewport.convertToViewportPoint(
              item.transform[4],
              item.transform[5],
            );
            const height = Math.max(
              item.height,
              Math.hypot(item.transform[2], item.transform[3]),
            );
            return {
              text: item.str,
              x: x / viewport.width,
              y: (y - height) / viewport.height,
              width: item.width / viewport.width,
              height: height / viewport.height,
            };
          }),
        number,
        figures.flatMap((figure) => (figure.rect ? [figure.rect] : [])),
      ),
    },
    headings,
    title: titleLines.map((line) => line.text).join(" "),
    lines: lines.map((line) => ({
      text: line.text,
      x: line.x / viewport.width,
      y: (line.y - line.height) / viewport.height,
      width: line.width / viewport.width,
      height: line.height / viewport.height,
    })),
  };
}

export async function extractPaper(
  pdf: PDFDocumentProxy,
  fallback: string,
  isCancelled: () => boolean,
  ops?: typeof OPS,
  options: {
    concurrency?: number;
    cleanupPage?: (number: number) => boolean;
  } = {},
): Promise<PaperData | null> {
  const pages: PageData[] = [];
  const headings: OutlineItem[] = [];
  const pageLines = new Map<number, PageTextBox[]>();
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
    const extracted = await Promise.all(
      Array.from(
        { length: Math.min(concurrency, pdf.numPages - start + 1) },
        async (_, offset) => {
          const number = start + offset;
          const page = await pdf.getPage(number);
          try {
            return await extractPage(page, number, ops);
          } finally {
            if (options.cleanupPage?.(number)) page.cleanup();
          }
        },
      ),
    );
    for (const page of extracted) {
      pages.push(page.data);
      pageLines.set(page.data.number, page.lines);
      headings.push(...page.headings);
      if (!title && page.title) title = page.title;
    }
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  }
  if (isCancelled()) return null;
  const bodies = extractTranslationBodies(
    pages.map((page) => ({
      number: page.number,
      text: page.text,
      lines: pageLines.get(page.number),
      visuals: page.figures.flatMap((figure) =>
        figure.rect ? [figure.rect] : [],
      ),
      captions: page.figures.flatMap((figure) =>
        figure.captionRect ? [figure.captionRect] : [],
      ),
    })),
  );
  for (const page of pages) page.translationText = bodies.get(page.number);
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
