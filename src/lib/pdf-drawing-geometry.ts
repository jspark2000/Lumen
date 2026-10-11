import type { OPS, PDFPageProxy } from "pdfjs-dist";
import { DRAWING_OP } from "./visual-bounds";

// Send only transforms/bounds, never PDF.js-owned image pixels or buffers.
// Every record is an opcode followed by six numeric slots.
export async function readDrawingGeometry(
  page: PDFPageProxy,
  ops: typeof OPS,
  isCancelled: () => boolean,
): Promise<Float64Array | null> {
  const list = await page.getOperatorList().catch(() => null);
  if (!list || isCancelled()) return null;
  const geometry: number[] = [];
  let pendingClip = false;
  for (let i = 0; i < list.fnArray.length; i++) {
    if (i > 0 && i % 2048 === 0) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      if (isCancelled()) return null;
    }
    const fn = list.fnArray[i],
      args = list.argsArray[i];
    if (fn === ops.save || fn === ops.paintFormXObjectBegin) {
      geometry.push(DRAWING_OP.save, 0, 0, 0, 0, 0, 0);
    }
    if (fn === ops.clip || fn === ops.eoClip) pendingClip = true;
    if (fn === ops.transform || (fn === ops.paintFormXObjectBegin && args[0])) {
      const matrix = fn === ops.transform ? args : args[0];
      geometry.push(
        DRAWING_OP.transform,
        matrix[0],
        matrix[1],
        matrix[2],
        matrix[3],
        matrix[4],
        matrix[5],
      );
    } else if (fn === ops.restore || fn === ops.paintFormXObjectEnd) {
      geometry.push(DRAWING_OP.restore, 0, 0, 0, 0, 0, 0);
      pendingClip = false;
    } else if (fn === ops.constructPath) {
      const box = args[2];
      if (box?.length === 4) {
        if (args[0] !== ops.endPath) {
          geometry.push(DRAWING_OP.path, box[0], box[1], box[2], box[3], 0, 0);
        }
        // PDF.js emits clip/eoClip before the constructPath that consumes it.
        // A painted path uses the old clip; the new clip affects later drawings.
        if (pendingClip) {
          geometry.push(DRAWING_OP.clip, box[0], box[1], box[2], box[3], 0, 0);
        }
      }
      pendingClip = false;
    } else if (
      fn === ops.paintImageXObject ||
      fn === ops.paintInlineImageXObject ||
      fn === ops.paintImageMaskXObject
    ) {
      geometry.push(DRAWING_OP.image, 0, 0, 0, 0, 0, 0);
    }
    if (fn === ops.paintFormXObjectBegin && args[1]?.length === 4) {
      const box = args[1];
      geometry.push(DRAWING_OP.clip, box[0], box[1], box[2], box[3], 0, 0);
    }
  }
  return new Float64Array(geometry);
}
