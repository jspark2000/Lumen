import type { PageLayout, Rect } from "./types";

export type PageTextBox = Rect & { text: string };

export const DEFAULT_PAGE_LAYOUT: PageLayout = {
  content: { x: 0.12, y: 0.1, width: 0.76, height: 0.8 },
  columns: 1,
  hasTitle: false,
};

const clamp = (value: number, min: number, max: number) =>
  Math.min(max, Math.max(min, value));

// Text coordinates are normalized to the original PDF, not the viewer zoom.
// This is a reading-layout approximation, not a pixel-perfect PDF rewrite.
export function inferPageLayout(
  boxes: PageTextBox[],
  number: number,
  visuals: Rect[] = [],
): PageLayout {
  const text = boxes.filter(
    (box) =>
      box.text.trim().length >= 2 &&
      !/^arXiv:/i.test(box.text.trim()) &&
      [box.x, box.y, box.width, box.height].every(Number.isFinite) &&
      box.x >= 0 &&
      box.y >= 0 &&
      box.y + box.height <= 0.96 &&
      box.width > 0 &&
      box.height > 0 &&
      box.x + box.width <= 1.02,
  );
  if (!text.length) return { ...DEFAULT_PAGE_LAYOUT };

  const regions = [...text, ...visuals];
  const left = clamp(Math.min(...regions.map((box) => box.x)), 0.04, 0.25);
  const top = clamp(Math.min(...regions.map((box) => box.y)), 0.04, 0.2);
  const right = clamp(
    1 - Math.max(...regions.map((box) => box.x + box.width)),
    0.04,
    0.25,
  );
  const bottom = clamp(
    1 - Math.max(...regions.map((box) => box.y + box.height)),
    0.04,
    0.18,
  );

  // Require substantial body lines on both sides, sharing several baselines.
  // Short author names, equations and table cells must not create fake columns.
  const body = text.filter(
    (box) => box.text.trim().length >= 28 && box.width >= 0.2,
  );
  const leftLines = body.filter(
    (box) => box.x < 0.4 && box.x + box.width <= 0.52,
  );
  const rightLines = body.filter((box) => box.x >= 0.48);
  const paired = leftLines.filter((leftLine) =>
    rightLines.some(
      (rightLine) =>
        Math.abs(leftLine.y - rightLine.y) <
        Math.max(leftLine.height, rightLine.height) * 0.75,
    ),
  ).length;
  const twoColumns =
    leftLines.length >= 8 &&
    rightLines.length >= 8 &&
    paired >= 6 &&
    leftLines.length + rightLines.length >= body.length * 0.65;
  const heights = text.map((box) => box.height).sort((a, b) => a - b);
  const bodyHeight = heights[Math.floor(heights.length / 2)];

  return {
    content: {
      x: left,
      y: top,
      width: 1 - left - right,
      height: 1 - top - bottom,
    },
    columns: twoColumns ? 2 : 1,
    hasTitle:
      number === 1 &&
      text.some((box) => box.y < 0.35 && box.height > bodyHeight * 1.4),
  };
}
