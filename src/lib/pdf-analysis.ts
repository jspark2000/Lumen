import type { TextContent, TextItem } from "pdfjs-dist/types/src/display/api";
import { inferPageLayout } from "./page-layout";
import type { PageTextBox } from "./page-layout";
import { extractTranslationBodies } from "./translation-source";
import { detectVisualBounds, drawingBoxes } from "./visual-bounds";
import { matchVisualCaption } from "./pdf-captions";
import { detectPageEquations } from "./pdf-equations";
import type { Figure, OutlineItem, PageData, Rect } from "./types";
import type { PdfAnalysis } from "./pdf-analysis-protocol";

export type PageViewport = {
  width: number;
  height: number;
  transform: number[];
};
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
  detachedCaptions?: Figure[];
  illustration?: Rect;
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

function getLines(
  items: TextItem[],
  viewport: PageViewport,
  mergeScripts = false,
): Line[] {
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
      (Math.abs(previous.y - y) < 3 ||
        (mergeScripts &&
          x - (previous.x + previous.width) < 5 &&
          Math.abs(previous.y - y) <
            Math.max(previous.height, height) * 0.65)) &&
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
  const captionLines = getLines(items, viewport, true);
  const figures: Figure[] = [];
  const headings: OutlineItem[] = [];
  for (let i = 0; i < captionLines.length; i++) {
    const line = captionLines[i];
    const next = captionLines[i + 1];
    const continuation = next &&
      next.y > line.y + line.height * 0.65 &&
      next.y - line.y <= Math.max(12, line.height * 1.65) &&
      Math.abs(next.x - line.x) <= 3 &&
      next.height <= line.height * 1.25 &&
      !matchVisualCaption(next.text)
      ? next.text : undefined;
    const inlineMatch = matchVisualCaption(line.text);
    const match = inlineMatch ?? matchVisualCaption(line.text, continuation);
    if (match) {
      const { kind, label } = match;
      let caption = line.text;
      const members = [line];
      for (let j = i + 1; j < Math.min(i + 40, captionLines.length); j++) {
        const next = captionLines[j];
        const rowCells =
          kind === "table" &&
          // The aligned description under a standalone label is caption text;
          // prose in the other page column is not a cell on that row.
          !(!inlineMatch && j === i + 1) &&
          captionLines.some(
            (other) =>
              other !== next &&
              Math.abs(other.y - next.y) < 2 &&
              (other.x > next.x + next.width + 8 ||
                next.x > other.x + other.width + 8),
          );
        if (
          rowCells ||
          next.y - captionLines[j - 1].y > Math.max(12, line.height * 1.65) ||
          next.height > line.height * 1.25 ||
          next.y < line.y ||
          Math.abs(next.x - line.x) > 50 ||
          (next.x > line.x + 6 &&
            /[.!?)]$/.test(captionLines[j - 1].text) &&
            /^[A-Z]/.test(next.text)) ||
          matchVisualCaption(next.text) ||
          /^\d+(?:\.\d+)*\s+[A-Z]/.test(next.text)
        )
          break;
        caption += " " + next.text;
        members.push(next);
      }
      const duplicate = figures.some((figure) => figure.label === label);
      figures.push({
        id: `${number}-${label.toLowerCase().replaceAll(" ", "-")}${duplicate ? `-${i}` : ""}`,
        kind,
        label,
        caption,
        page: number,
        y: Math.max(0, (line.y - line.height) / viewport.height),
        captionRect: {
          x: Math.min(...members.map((item) => item.x)) / viewport.width,
          y:
            Math.min(...members.map((item) => item.y - item.height)) /
            viewport.height,
          width:
            (Math.max(...members.map((item) => item.x + item.width)) -
              Math.min(...members.map((item) => item.x))) /
            viewport.width,
          height:
            (Math.max(...members.map((item) => item.y)) -
              Math.min(...members.map((item) => item.y - item.height))) /
            viewport.height,
        },
      });
    }
  }
  for (const line of lines) {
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
      const [x, y] = convertPoint(
        viewport,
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
    });
  const pageLines = lines.map((line) => ({
    text: line.text, x: line.x / viewport.width,
    y: (line.y - line.height) / viewport.height,
    width: line.width / viewport.width, height: line.height / viewport.height,
  }));
  const layout = inferPageLayout(boxes, number,
    figures.flatMap((figure) => (figure.rect ? [figure.rect] : [])));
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
      equations: detectPageEquations(number, viewport, pageLines, layout,
        figures.flatMap(f=>f.captionRect ? [f.captionRect] : [])),
      layout,
    },
    headings,
    title: titleLines.map((line) => line.text).join(" "),
    lines: pageLines,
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
    // Illustration plates may place their legend on the preceding or following
    // page. Only inspect uncaptioned pages with little running prose.
    return hasFigures || page.lines.filter(line => line.text.length > 55).length <= 16;
  }

  visuals(number: number, geometry: Float64Array): undefined {
    const page = this.extracted.get(number);
    if (!page) throw new Error(`Missing PDF page ${number}`);
    const { viewport } = page;
    const figures = page.data.figures;
    const graphics = drawingBoxes(viewport, geometry);
    if (!figures.length) {
      const { width, height } = viewport;
      const marks = graphics.filter(b => b.top > height * 0.05 && b.bottom < height * 0.95 &&
        b.right > b.left && b.bottom - b.top > 2);
      if (marks.length) {
        const { left, right, top, bottom } = marks.reduce((a, b) => ({
          left: Math.min(a.left, b.left), right: Math.max(a.right, b.right),
          top: Math.min(a.top, b.top), bottom: Math.max(a.bottom, b.bottom),
        }));
        if (bottom - top > height * 0.48 && right - left > width * 0.4) {
          const labels = page.lines.filter(l => l.text.length < 55 && l.y > 0.05 &&
            l.y + l.height < 0.95 && l.y * height >= top - 18 && l.y * height <= bottom + 12);
          const x = Math.max(0, Math.min(left / width, ...labels.map(l => l.x)) - 0.01);
          const y = Math.max(0, Math.min(top / height, ...labels.map(l => l.y)) - 0.01);
          page.illustration = { x, y,
            width: Math.min(1, Math.max(right / width, ...labels.map(l => l.x + l.width)) + 0.01) - x,
            height: Math.min(1, Math.max(bottom / height, ...labels.map(l => l.y + l.height)) + 0.01) - y };
        }
      }
      return;
    }
    // A table's first rule/background is a stronger caption boundary than the
    // text extraction order: column headings must never become caption prose.
    for (const figure of figures) {
      if (figure.kind !== "table" || !figure.captionRect) continue;
      const caption = figure.captionRect;
      const first = page.lines.find(
        (line) =>
          Math.abs(line.y - figure.y) < 0.002 &&
          Math.abs(line.x - caption.x) < 0.002,
      );
      if (!first) continue;
      const boundary = graphics
        .filter(
          (b) =>
            b.top >= (first.y + first.height) * viewport.height - 1 &&
            b.top < (caption.y + caption.height) * viewport.height + 3 &&
            b.right - b.left > viewport.width * 0.15 &&
            b.left < (caption.x + caption.width) * viewport.width &&
            b.right > caption.x * viewport.width,
        )
        .sort((a, b) => a.top - b.top)[0];
      if (!boundary) continue;
      const kept = page.lines.filter(
        (line) =>
          line.y >= first.y - 0.001 &&
          (line.y + line.height) * viewport.height < boundary.top + 1 &&
          line.x >= caption.x - 0.002 &&
          line.x + line.width <= caption.x + caption.width + 0.002,
      );
      if (!kept.length) continue;
      figure.caption = kept.map((line) => line.text).join(" ");
      caption.height =
        Math.max(...kept.map((line) => line.y + line.height)) - caption.y;
    }
    const bounds = detectVisualBounds(
      viewport,
      geometry,
      figures,
      page.lines,
      graphics,
    );
    for (const figure of figures) {
      figure.rect = bounds.get(figure.id);
      const rect = figure.rect,
        caption = figure.captionRect;
      if (
        !rect ||
        !caption ||
        rect.x + rect.width <= caption.x ||
        rect.x >= caption.x + caption.width
      )
        continue;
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
    // References embedded in prose can look like labels. Without nearby visual
    // evidence they must not produce a misleading full-page "figure" capture.
    const distance = (figure: Figure) => {
      const r = figure.rect!,
        c = figure.captionRect!;
      return Math.max(c.y - r.y - r.height, r.y - c.y - c.height, 0);
    };
    const selected = new Map<string, Figure>();
    for (const figure of figures.filter((figure) => figure.rect)) {
      const previous = selected.get(figure.label);
      if (!previous || distance(figure) < distance(previous))
        selected.set(figure.label, figure);
    }
    page.detachedCaptions = figures.filter(f => f.kind === "figure" && !selected.has(f.label) &&
      /^(?:Extended Data )?Fig(?:ure)?\.?\s*\d+\s*[|｜]/i.test(f.caption) &&
      (f.y < 0.15 || f.y > 0.65));
    page.data.figures = [...selected.values()];
    page.data.layout = inferPageLayout(
      page.boxes,
      number,
      page.data.figures.flatMap((figure) => (figure.rect ? [figure.rect] : [])),
    );
    page.data.equations = detectPageEquations(number, viewport, page.lines, page.data.layout,
      page.data.figures.flatMap(f=>[...(f.rect ? [f.rect] : []),...(f.captionRect ? [f.captionRect] : [])]));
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
    for (const page of extracted) {
      for (const caption of page.detachedCaptions ?? []) {
        const neighbor = this.extracted.get(page.data.number + (caption.y < 0.15 ? -1 : 1));
        if (!neighbor?.illustration || neighbor.data.figures.length) continue;
        const rect = neighbor.illustration;
        neighbor.data.figures.push({ ...caption, page: neighbor.data.number, rect, y: rect.y, captionRect: undefined });
        neighbor.data.equations = detectPageEquations(neighbor.data.number, neighbor.viewport,
          neighbor.lines, neighbor.data.layout!, [rect]);
      }
    }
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
    preview: async (number) => session.getPage(number).data,
    finish: async () => session.finish(),
    dispose: () => session.dispose(),
  };
}
