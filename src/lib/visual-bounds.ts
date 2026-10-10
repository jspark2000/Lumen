import type { PDFPageProxy, OPS } from "pdfjs-dist";
import type { Figure, Rect } from "./types";

type Box = { left: number; top: number; right: number; bottom: number };
type Matrix = number[];
function multiply(a: Matrix, b: Matrix): Matrix {
  return [
    a[0] * b[0] + a[2] * b[1],
    a[1] * b[0] + a[3] * b[1],
    a[0] * b[2] + a[2] * b[3],
    a[1] * b[2] + a[3] * b[3],
    a[0] * b[4] + a[2] * b[5] + a[4],
    a[1] * b[4] + a[3] * b[5] + a[5],
  ];
}
function union(a: Box, b: Box): Box {
  return {
    left: Math.min(a.left, b.left),
    top: Math.min(a.top, b.top),
    right: Math.max(a.right, b.right),
    bottom: Math.max(a.bottom, b.bottom),
  };
}

// Read actual PDF drawing geometry; no invisible hit layer covers selectable text.
export async function detectVisualBounds(
  page: PDFPageProxy,
  figures: Figure[],
  ops: typeof OPS,
): Promise<Map<string, Rect>> {
  const viewport = page.getViewport({ scale: 1 });
  const list = await page.getOperatorList();
  let matrix: Matrix = [1, 0, 0, 1, 0, 0];
  const stack: Matrix[] = [];
  const graphics: Box[] = [];
  for (let i = 0; i < list.fnArray.length; i++) {
    const fn = list.fnArray[i],
      args = list.argsArray[i];
    if (fn === ops.save) stack.push([...matrix]);
    else if (fn === ops.restore) matrix = stack.pop() || matrix;
    else if (fn === ops.transform) matrix = multiply(matrix, args);
    else if (fn === ops.paintFormXObjectBegin) {
      stack.push([...matrix]);
      if (args[0]) matrix = multiply(matrix, args[0]);
    } else if (fn === ops.paintFormXObjectEnd) matrix = stack.pop() || matrix;
    else {
      const raw =
        fn === ops.constructPath && args[0] !== ops.endPath
          ? args[2]
          : [
                ops.paintImageXObject,
                ops.paintInlineImageXObject,
                ops.paintImageMaskXObject,
              ].includes(fn)
            ? [0, 0, 1, 1]
            : null;
      if (!raw || raw.length !== 4) continue;
      const m = multiply(viewport.transform, matrix);
      const points = [
        [raw[0], raw[1]],
        [raw[2], raw[3]],
        [raw[0], raw[3]],
        [raw[2], raw[1]],
      ].map(([x, y]) => [
        m[0] * x + m[2] * y + m[4],
        m[1] * x + m[3] * y + m[5],
      ]);
      const xs = points.map((p) => p[0]),
        ys = points.map((p) => p[1]);
      const box = {
        left: Math.min(...xs),
        right: Math.max(...xs),
        top: Math.min(...ys),
        bottom: Math.max(...ys),
      };
      const w = box.right - box.left,
        h = box.bottom - box.top;
      if (
        (w > 25 || h > 25) &&
        !(w > viewport.width * 0.9 && h > viewport.height * 0.9)
      )
        graphics.push(box);
    }
  }
  const results = new Map<string, Rect>();
  const ordered = [...figures].sort((a, b) => a.y - b.y);
  for (let i = 0; i < ordered.length; i++) {
    const figure = ordered[i],
      caption = figure.y * viewport.height;
    const lower = (ordered[i - 1]?.y || 0) * viewport.height;
    const upper = (ordered[i + 1]?.y || 0.95) * viewport.height;
    const eligible = graphics.filter((b) =>
      figure.kind === "table"
        ? b.right - b.left > viewport.width * 0.18 && b.bottom - b.top < 4
        : b.bottom - b.top > 12,
    );
    const before = eligible
      .filter((b) => b.top >= lower && b.bottom <= caption + 3)
      .sort((a, b) => b.bottom - a.bottom);
    const after = eligible
      .filter((b) => b.top > caption && b.bottom < upper)
      .sort((a, b) => a.top - b.top);
    const beforeDistance = before[0] ? caption - before[0].bottom : Infinity;
    const afterDistance = after[0] ? after[0].top - caption : Infinity;
    const useAfter =
      figure.kind === "table"
        ? afterDistance < 110
        : afterDistance < beforeDistance;
    const candidates = useAfter ? after : before;
    if (!candidates.length || Math.min(beforeDistance, afterDistance) > 130)
      continue;
    let box = candidates[0];
    for (const candidate of candidates.slice(1)) {
      const gap = useAfter
        ? candidate.top - box.bottom
        : box.top - candidate.bottom;
      if (gap > (figure.kind === "table" ? 100 : 45)) break;
      box = union(box, candidate);
    }
    if (box.bottom - box.top < 12) continue;
    const x = Math.max(0, box.left - 8),
      y = Math.max(0, box.top - 8);
    results.set(figure.id, {
      x: x / viewport.width,
      y: y / viewport.height,
      width: (Math.min(viewport.width, box.right + 8) - x) / viewport.width,
      height: (Math.min(viewport.height, box.bottom + 8) - y) / viewport.height,
    });
  }
  return results;
}
