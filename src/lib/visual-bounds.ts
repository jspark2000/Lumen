import type { PageViewport } from "./pdf-analysis";
import type { Figure, Rect } from "./types";
import type { PageTextBox } from "./page-layout";

export const DRAWING_OP = {
  save: 0,
  restore: 1,
  transform: 2,
  path: 3,
  image: 4,
  clip: 5,
} as const;
export const DRAWING_STRIDE = 7;

export type DrawingBox = {
  left: number;
  top: number;
  right: number;
  bottom: number;
};
type Box = DrawingBox;
type Matrix = ArrayLike<number>;
function multiply(a: Matrix, b: Matrix): number[] {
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
function intersect(a: Box, b: Box): Box {
  return {
    left: Math.max(a.left, b.left),
    top: Math.max(a.top, b.top),
    right: Math.min(a.right, b.right),
    bottom: Math.min(a.bottom, b.bottom),
  };
}

// Read actual PDF drawing geometry; no invisible hit layer covers selectable text.
export function drawingBoxes(
  viewport: PageViewport,
  geometry: Float64Array,
): DrawingBox[] {
  let matrix: number[] = [1, 0, 0, 1, 0, 0];
  let clip: Box = {
    left: 0,
    top: 0,
    right: viewport.width,
    bottom: viewport.height,
  };
  const stack: { matrix: number[]; clip: Box }[] = [];
  const graphics: Box[] = [];
  for (let i = 0; i < geometry.length; i += DRAWING_STRIDE) {
    const fn = geometry[i];
    const args = geometry.subarray(i + 1, i + DRAWING_STRIDE);
    if (fn === DRAWING_OP.save) stack.push({ matrix: [...matrix], clip });
    else if (fn === DRAWING_OP.restore) {
      const saved = stack.pop();
      if (saved) ({ matrix, clip } = saved);
    } else if (fn === DRAWING_OP.transform) matrix = multiply(matrix, args);
    else {
      const raw =
        fn === DRAWING_OP.path || fn === DRAWING_OP.clip
          ? args.subarray(0, 4)
          : fn === DRAWING_OP.image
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
      const bounds = {
        left: Math.min(...xs),
        right: Math.max(...xs),
        top: Math.min(...ys),
        bottom: Math.max(...ys),
      };
      if (!Object.values(bounds).every(Number.isFinite)) continue;
      if (fn === DRAWING_OP.clip) {
        // Keep clips in page coordinates, even when subsequent drawings change
        // the transform. Bounding boxes conservatively cover nonrectangular clips.
        clip = intersect(clip, bounds);
        continue;
      }
      if (clip.left >= clip.right || clip.top >= clip.bottom) continue;
      const box = intersect(bounds, clip);
      const w = box.right - box.left,
        h = box.bottom - box.top;
      if (
        w >= 0 &&
        h >= 0 &&
        (w > 2 || h > 2) &&
        !(w > viewport.width * 0.9 && h > viewport.height * 0.9)
      )
        graphics.push(box);
    }
  }
  return graphics;
}

const overlapX = (a: Box, b: Box) =>
  Math.min(a.right, b.right) - Math.max(a.left, b.left);
const overlapY = (a: Box, b: Box) =>
  Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
function fromRect(rect: Rect, viewport: PageViewport): Box {
  return {
    left: rect.x * viewport.width,
    right: (rect.x + rect.width) * viewport.width,
    top: rect.y * viewport.height,
    bottom: (rect.y + rect.height) * viewport.height,
  };
}

export function detectVisualBounds(
  viewport: PageViewport,
  geometry: Float64Array,
  figures: Figure[],
  lines: PageTextBox[] = [],
  graphics = drawingBoxes(viewport, geometry),
): Map<string, Rect> {
  // Some PDF generators stroke each table cell separately. Reassemble
  // touching collinear rules before applying the minimum table width.
  const segments = graphics.filter(b => b.bottom - b.top < 0.5 && b.right - b.left > 4)
    .sort((a, b) => a.top - b.top || a.left - b.left);
  const rules: Box[] = [];
  for (const segment of segments) {
    const last = rules.at(-1);
    if (last && Math.abs(last.top - segment.top) < 0.1 &&
      segment.left >= last.left && Math.abs(segment.left - last.right) < 1) {
      rules[rules.length - 1] = union(last, segment);
    } else rules.push(segment);
  }
  const originalSegments = new Set(segments);
  const tableGraphics = [...graphics, ...rules.filter(rule => !originalSegments.has(rule))];
  const results = new Map<string, Rect>();
  const captions = figures.map((f) =>
    fromRect(f.captionRect || { x: 0, y: f.y, width: 1, height: 0 }, viewport),
  );
  const text = lines
    .filter((line) => line.text.trim())
    .map((line) => ({ ...fromRect(line, viewport), text: line.text }));
  const inCaption = (b: Box) =>
    captions.some(
      (c) =>
        overlapX(b, c) > 0 && b.top >= c.top - 1 && b.bottom <= c.bottom + 1,
    );
  const proseCandidates = text.filter(
    (b) =>
      !inCaption(b) &&
      !/^\(?[a-h]\)/i.test(b.text) &&
      b.text.length > 36 &&
      b.text.split(/\s+/).length >= 5 &&
      (b.text.match(/[a-z]/gi)?.length || 0) /
        b.text.replace(/\s/g, "").length >
        0.65,
  );
  const prose = proseCandidates.filter((b) =>
    proseCandidates.some(
      (other) =>
        other !== b &&
        Math.abs(other.top - b.top) < 22 &&
        Math.abs(other.left - b.left) < 25,
    ),
  );
  // Paragraph endings can be too short to qualify on their own. Follow the
  // established paragraph's alignment, font height and line spacing so these
  // lines cannot expand a nearby figure crop. Drawing text stays eligible for
  // axis titles/legends, and a larger gap stops propagation into panel labels.
  for (const b of [...text].sort((a, b) => a.top - b.top)) {
    if (
      prose.includes(b) ||
      inCaption(b) ||
      graphics.some((g) => overlapX(g, b) > 0 && overlapY(g, b) > 0)
    )
      continue;
    const height = b.bottom - b.top;
    if (
      prose.some((p) => {
        const previousHeight = p.bottom - p.top;
        return (
          b.top >= p.bottom - 1 &&
          b.top > p.top &&
          b.top - p.top <= previousHeight * 1.65 &&
          Math.abs(b.left - p.left) < 6 &&
          Math.abs(height - previousHeight) <= previousHeight * 0.15
        );
      })
    )
      prose.push(b);
  }
  for (const [index, figure] of [...figures.entries()].sort(
    (a, b) => Number(b[1].kind === "table") - Number(a[1].kind === "table"),
  )) {
    const caption = captions[index];
    const table = figure.kind === "table";
    const aligned = (b: Box) =>
      overlapX(b, caption) >
      Math.min(b.right - b.left, caption.right - caption.left) * 0.15;
    const others = captions.filter(
      (_, i) => i !== index && figures[i].label !== figure.label,
    );
    // Captions on the same row identify separate columns, not panels of one visual.
    const peers = others.filter(
      (c) => Math.abs(c.top - caption.top) < 20 && overlapY(c, caption) > 0 && overlapX(c, caption) <= 0,
    );
    const laneLeft = Math.max(
      0,
      ...peers.filter((c) => c.right <= caption.left).map((c) => c.right + 3),
    );
    const laneRight = Math.min(
      viewport.width,
      ...peers.filter((c) => c.left >= caption.right).map((c) => c.left - 3),
    );
    const inLane = (b: Box) =>
      b.left >= laneLeft - 2 && b.right <= laneRight + 2;
    const crossesCaption = (b: Box) =>
      others.some((c) => overlapX(b, c) > 3 && overlapY(b, c) > 1);
    const lower = Math.max(
      0,
      ...others
        .filter((c) => aligned(c) && c.bottom <= caption.top)
        .map((c) => c.bottom),
    );
    const upper = Math.min(
      viewport.height * 0.96,
      ...others
        .filter((c) => aligned(c) && c.top >= caption.bottom)
        .map((c) => c.top),
    );
    const occupied = table
      ? []
      : figures
          .filter((f) => f.kind === "table" && results.has(f.id))
          .map((f) => fromRect(results.get(f.id)!, viewport));
    const inTable = (b: Box) =>
      occupied.some(
        (t) =>
          b.left >= t.left - 1 &&
          b.right <= t.right + 1 &&
          b.top >= t.top - 1 &&
          b.bottom <= t.bottom + 1,
      );
    const verticalDistance = (a: Box, b: Box) =>
      Math.max(a.top - b.bottom, b.top - a.bottom, 0);
    const belongsToFigure = (b: Box) =>
      table &&
      b.bottom - b.top > 25 &&
      captions.some(
        (c, i) =>
          figures[i].kind === "figure" &&
          overlapX(b, c) > 0 &&
          verticalDistance(b, c) < verticalDistance(b, caption),
      );
    const eligible = (table ? tableGraphics : graphics)
      .filter((b) => !inTable(b) && !belongsToFigure(b))
      .map((b) =>
        table &&
        b.top >= caption.top - 20 &&
        b.top < caption.bottom &&
        b.bottom > caption.bottom + 15 &&
        b.right - b.left > viewport.width * 0.2
          ? { ...b, top: caption.bottom + 2 }
          : b,
      )
      .filter(
        (b) =>
          !(b.top < viewport.height * 0.065 && b.bottom - b.top < 4) &&
          !(b.top < viewport.height * 0.05 && b.bottom - b.top < 20) &&
          !(
            b.right - b.left < 25 &&
            b.bottom - b.top > viewport.height * 0.4 &&
            prose.some((p) => overlapX(p, b) > -20 && overlapY(p, b) > 0)
          ) &&
          inLane(b) &&
          !crossesCaption(b) &&
          (table
            ? b.right - b.left > viewport.width * 0.15
            : b.bottom - b.top > 3),
      );
    const before = eligible
      .filter(
        (b) => aligned(b) && b.top >= lower && b.bottom <= caption.top + 2,
      )
      .sort((a, b) => b.bottom - a.bottom);
    const after = eligible
      .filter(
        (b) => aligned(b) && b.top >= caption.bottom - 1 && b.bottom <= upper,
      )
      .sort((a, b) => a.top - b.top);
    const beforeHasBody =
      !table ||
      before.some((b) => b.bottom - b.top >= 12) ||
      (before.length > 1 && before[0].bottom - before.at(-1)!.top >= 12);
    const beforeDistance =
      before[0] && beforeHasBody ? caption.top - before[0].bottom : Infinity;
    const afterDistance = after[0] ? after[0].top - caption.bottom : Infinity;
    // Side captions (e.g. ProteinMPNN Fig. 2) occupy a separate column.
    const side =
      !table && caption.right - caption.left < viewport.width * 0.38
        ? eligible
            .filter(
              (b) =>
                (b.right <= caption.left + 2 || b.left >= caption.right - 2) &&
                b.bottom - b.top >= 60 &&
                b.top <= caption.top + 25 &&
                b.bottom > caption.top + 25 &&
                Math.max(caption.left - b.right, b.left - caption.right) < 80,
            )
            .sort((a, b) => b.bottom - b.top - (a.bottom - a.top))
        : [];
    const substantialBefore =
      !table &&
      beforeDistance < 45 &&
      before.some(
        (b) => b.bottom - b.top > 25 && caption.top - b.bottom < 45,
      ) &&
      (!after[0] || after[0].bottom - after[0].top < 25);
    const direction = side.length
      ? "side"
      : !substantialBefore && afterDistance < beforeDistance
        ? "after"
        : "before";
    const candidates =
      direction === "side"
        ? eligible.filter(
            (b) =>
              b.top >= lower &&
              b.bottom <= upper &&
              (side[0].right <= caption.left + 2
                ? b.right <= caption.left + 2
                : b.left >= caption.right - 2),
          )
        : eligible.filter((b) =>
            direction === "after"
              ? b.top >= caption.bottom - 1 && b.bottom <= upper
              : b.top >= lower && b.bottom <= caption.top + 2,
          );
    const seed =
      direction === "side"
        ? side[0]
        : direction === "after"
          ? after[0]
          : before[0];
    if (
      !seed ||
      (direction !== "side" && Math.min(beforeDistance, afterDistance) > 130)
    )
      continue;
    // Some tables have only top/header/bottom rules, hundreds of points apart.
    // Continuous multi-column rows between matching rules are stronger evidence
    // than the prose heuristic, which also matches long descriptions in cells.
    const ruledTable = table ? candidates
      .filter((b) =>
        Math.abs(b.left - seed.left) < 3 &&
        Math.abs(b.right - seed.right) < 3 &&
        b.bottom - b.top < 3 &&
        Math.abs(b.top - seed.top) > 20)
      .map((b) => union(seed, b))
      .filter((region) => {
        if (crossesCaption(region)) return false;
        const rows = text.filter((t) =>
          t.left >= region.left - 2 && t.right <= region.right + 2 &&
          t.top >= region.top - 1 && t.bottom <= region.bottom + 1)
          .sort((a, b) => a.top - b.top);
        let bottom = region.top;
        let cells = 0;
        for (const row of rows) {
          if (row.top - bottom > 30) return false;
          bottom = Math.max(bottom, row.bottom);
          if (rows.some((other) => other !== row &&
            Math.abs(other.top - row.top) < 3 &&
            other.left > row.right + 8)) cells++;
        }
        return cells >= 3 && region.bottom - bottom <= 30;
      })
      .sort((a, b) => (b.bottom - b.top) - (a.bottom - a.top))[0] : undefined;
    const insideRuledTable = (b: Box) => !!ruledTable &&
      b.left >= ruledTable.left - 2 && b.right <= ruledTable.right + 2 &&
      b.top >= ruledTable.top - 1 && b.bottom <= ruledTable.bottom + 1;
    const blocked = (a: Box, b: Box) => {
      const top = Math.min(a.bottom, b.bottom),
        bottom = Math.max(a.top, b.top);
      return (
        bottom > top &&
        prose.some(
          (p) =>
            !insideRuledTable(p) &&
            p.top >= top - 1 &&
            p.bottom <= bottom + 1 &&
            overlapX(p, union(a, b)) > Math.min(p.right - p.left, 60),
        )
      );
    };
    if (direction !== "side" && blocked(seed, caption)) continue;
    let box = seed;
    const used = new Set([seed]);
    // Join all panels/rules in a visual, including wide gaps between panel rows.
    // Captions and prose stop growth so neighboring visuals/body text stay out.
    for (let pass = 0; pass < candidates.length; pass++) {
      let changed = false;
      for (const candidate of candidates) {
        if (used.has(candidate)) continue;
        if (
          table &&
          candidate.right - candidate.left < (box.right - box.left) * 0.65
        )
          continue;
        const verticalGap = Math.max(
          candidate.top - box.bottom,
          box.top - candidate.bottom,
          0,
        );
        const horizontalGap = Math.max(
          candidate.left - box.right,
          box.left - candidate.right,
          0,
        );
        if (
          (verticalGap > (table ? 110 : 90) && !insideRuledTable(candidate)) ||
          horizontalGap > (table ? 55 : 100) ||
          blocked(box, candidate)
        )
          continue;
        // Do not pull a running page header rule into a table or figure.
        if (
          candidate.top < viewport.height * 0.06 &&
          candidate.bottom - candidate.top < 4
        )
          continue;
        const joined = union(box, candidate);
        if (crossesCaption(joined)) continue;
        box = joined;
        used.add(candidate);
        changed = true;
      }
      if (!changed) break;
    }
    // Axis titles, legends and table cells are PDF text, not drawing operators.
    // Expand to nearby short text; never to body paragraphs or caption text.
    const drawingExtent = box;
    // A neighboring prose column can contain short headings, citations and
    // equation fragments that are not prose on their own. Use its repeated
    // body lines as a boundary so those fragments cannot widen a figure crop.
    const beside = prose.filter((p) => overlapY(p, drawingExtent) > 0);
    const leftProse = beside.filter((p) => p.right <= drawingExtent.left);
    const rightProse = beside.filter((p) => p.left >= drawingExtent.right);
    const textLeft = !table && leftProse.length >= 2
      ? Math.max(...leftProse.map((p) => p.right)) : 0;
    const textRight = !table && rightProse.length >= 2
      ? Math.min(...rightProse.map((p) => p.left)) : viewport.width;
    const orderedText = [...text].sort((a, b) =>
      direction === "before" ? b.bottom - a.bottom : a.top - b.top,
    );
    for (let pass = 0; pass < 2; pass++) {
      for (const t of orderedText) {
        if (t.left < textLeft - 2 || t.right > textRight + 2) continue;
        if (
          table &&
          (t.left < drawingExtent.left - 22 ||
            t.right > drawingExtent.right + 22)
        )
          continue;
        // PDF text extraction can join a table row to prose in the next column.
        if (
          table &&
          t.right - t.left > (box.right - box.left) * 1.4 &&
          t.text.split(/\s+/).length >= 5
        )
          continue;
        if (
          inTable(t) ||
          !inLane(t) ||
          inCaption(t) ||
          (prose.includes(t) && !insideRuledTable(t)) ||
          t.top < viewport.height * 0.055 ||
          t.bottom > viewport.height * 0.96
        )
          continue;
        if (direction === "before" && (t.bottom > caption.top || t.top < lower))
          continue;
        if (
          direction === "after" &&
          (t.top < caption.bottom || t.bottom > upper)
        )
          continue;
        if (direction === "side" && overlapX(t, caption) > 0) continue;
        const vg = Math.max(t.top - box.bottom, box.top - t.bottom, 0);
        const hg = Math.max(t.left - box.right, box.left - t.right, 0);
        if (vg > (table ? 16 : 14) || hg > (table ? 22 : 28) || blocked(box, t))
          continue;
        const joined = union(box, t);
        if (!crossesCaption(joined)) box = joined;
      }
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
