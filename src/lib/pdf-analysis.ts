import type { TextContent, TextItem } from "pdfjs-dist/types/src/display/api";
import { inferPageLayout } from "./page-layout";
import type { PageTextBox } from "./page-layout";
import { extractTranslationBodies } from "./translation-source";
import { detectVisualBounds } from "./visual-bounds";
import type { Figure, OutlineItem, PageData } from "./types";
import type { PdfAnalysis } from "./pdf-analysis-protocol";

export type PageViewport = { width: number; height: number; transform: number[] };
export type PageSnapshot = {
  number: number;
  viewport: PageViewport;
  items: TextContent["items"];
};
export type PageAnalysis = {
  data: PageData;
  headings: OutlineItem[];
  title: string;
  lines: PageTextBox[];
};
type AnalyzedPage = PageAnalysis & {
  boxes: PageTextBox[];
  viewport: PageViewport;
};
export type PaperAnalysis = {
  pages: PageData[];
  headings: OutlineItem[];
  title: string;
};

function convertPoint(viewport: PageViewport, x: number, y: number) {
  const m = viewport.transform;
  return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
}

type Line = {
  text: string;
  x: number;
  y: number;
  height: number;
  width: number;
};

function getLines(items: TextItem[], viewport: PageViewport): Line[] {
  const lines: Line[] = [];
  for (const item of items) {
    if (!item.str.trim()) continue;
    const [x, y] = convertPoint(viewport, item.transform[4], item.transform[5]);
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

function analyzePage(input: PageSnapshot): AnalyzedPage {
  const { number, viewport } = input;
  const items = input.items.filter((item): item is TextItem => "str" in item);
  const lines = getLines(items, viewport);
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
  const titleLines =
    number === 1
      ? lines.filter(
          (line) =>
            line.y < viewport.height * 0.38 &&
            line.height > 16 &&
            !/arXiv|preprint/i.test(line.text),
        )
      : [];
  const boxes = items
    .filter(
      (item) =>
        Math.abs(item.transform[1]) <= Math.abs(item.transform[0]) * 0.15,
    )
    .map((item) => {
      const [x, y] = convertPoint(viewport, item.transform[4], item.transform[5]);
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
    });
  return {
    boxes,
    viewport,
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
        boxes,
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

// Pure geometry/text work; this module does not access the DOM or PDF proxies.
export class PdfAnalysisSession {
  private readonly extracted = new Map<number, AnalyzedPage>();

  page(input: PageSnapshot): boolean {
    const page = analyzePage(input);
    this.extracted.set(input.number, page);
    const hasFigures = page.data.figures.length > 0;
    if (!hasFigures) page.boxes = [];
    return hasFigures;
  }

  visuals(number: number, geometry: Float64Array): undefined {
    const page = this.extracted.get(number);
    if (!page) throw new Error(`Missing PDF page ${number}`);
    const { viewport } = page;
    const figures = page.data.figures;
    const bounds = detectVisualBounds(viewport, geometry, figures);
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
    page.data.layout = inferPageLayout(
      page.boxes,
      number,
      figures.flatMap((figure) => (figure.rect ? [figure.rect] : [])),
    );
    page.boxes = [];
  }

  getPage(number: number): PageAnalysis {
    const page = this.extracted.get(number);
    if (!page) throw new Error(`Missing PDF page ${number}`);
    return {
      data: page.data,
      headings: page.headings,
      title: page.title,
      lines: page.lines,
    };
  }

  finish(): PaperAnalysis {
    const extracted = [...this.extracted.values()].sort(
      (a, b) => a.data.number - b.data.number,
    );
    const pages = extracted.map((page) => page.data);
    const bodies = extractTranslationBodies(
      extracted.map((page) => ({
        number: page.data.number,
        text: page.data.text,
        lines: page.lines,
        visuals: page.data.figures.flatMap((figure) =>
          figure.rect ? [figure.rect] : [],
        ),
        captions: page.data.figures.flatMap((figure) =>
          figure.captionRect ? [figure.captionRect] : [],
        ),
      })),
    );
    for (const page of pages) page.translationText = bodies.get(page.number);
    this.extracted.clear();
    return {
      pages,
      headings: extracted.flatMap((page) => page.headings),
      title: extracted.find((page) => page.title)?.title || "",
    };
  }

  dispose() {
    this.extracted.clear();
  }
}

// Node-side extraction/tests reuse exactly the same analysis implementation.
export function createInlinePdfAnalysis(
  session = new PdfAnalysisSession(),
): PdfAnalysis {
  return {
    page: async (input) => session.page(input),
    visuals: async (number, geometry) => session.visuals(number, geometry),
    finish: async () => session.finish(),
    dispose: () => session.dispose(),
  };
}
