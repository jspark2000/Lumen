export const MIN_PDF_ZOOM = 0.5;
export const MAX_PDF_ZOOM = 2;

export function wheelPdfZoom(
  zoom: number,
  delta: number,
  mode: number,
  viewportHeight: number,
) {
  if (!Number.isFinite(delta)) return zoom;
  const pixels = delta * (mode === 1 ? 16 : mode === 2 ? viewportHeight : 1);
  // Normalize mouse wheels/trackpads and bound unusually large wheel events.
  const factor = Math.exp(-Math.max(-240, Math.min(240, pixels)) * 0.002);
  return Math.min(
    MAX_PDF_ZOOM,
    Math.max(MIN_PDF_ZOOM, Math.round(zoom * factor * 10000) / 10000),
  );
}
