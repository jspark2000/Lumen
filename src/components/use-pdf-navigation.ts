"use client";

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  type RefObject,
} from "react";
import { pageAtScroll } from "@/lib/performance";
import { wheelPdfZoom } from "@/lib/pdf-navigation";

type Pan = {
  pointer: number;
  x: number;
  y: number;
  left: number;
  top: number;
  nextX: number;
  nextY: number;
  maxLeft: number;
  maxTop: number;
};
type ZoomAnchor = {
  element: HTMLElement;
  zoom: number;
  x: number;
  y: number;
  fractionX: number;
  fractionY: number;
};
const INTERACTIVE =
  'button, a, input, textarea, select, [role="button"], [role="separator"], [contenteditable]:not([contenteditable="false"])';

export function usePdfNavigation(
  root: RefObject<HTMLDivElement | null>,
  pageBottoms: RefObject<number[]>,
  zoom: number,
  onZoomChange: (zoom: number) => void,
) {
  const currentZoom = useRef(zoom);
  const desiredZoom = useRef(zoom);
  const zoomFrame = useRef<number | null>(null);
  const anchor = useRef<ZoomAnchor | null>(null);
  useLayoutEffect(() => {
    currentZoom.current = zoom;
    if (zoomFrame.current === null) desiredZoom.current = zoom;
  }, [zoom]);

  // Restore after React has resized the pages, before painting. Using the
  // actual page rectangle also accounts for centering and translation width.
  const restoreZoomAnchor = useCallback(() => {
    const point = anchor.current;
    if (!point || point.zoom !== currentZoom.current) return false;
    anchor.current = null;
    const viewport = root.current;
    if (!viewport?.contains(point.element)) return false;
    const bounds = point.element.getBoundingClientRect();
    viewport.scrollTo({
      left:
        viewport.scrollLeft +
        bounds.left +
        point.fractionX * bounds.width -
        point.x,
      top:
        viewport.scrollTop +
        bounds.top +
        point.fractionY * bounds.height -
        point.y,
      behavior: "instant",
    });
    return true;
  }, [root]);

  useEffect(() => {
    const viewport = root.current;
    if (!viewport) return;
    let pan: Pan | null = null;
    let panFrame: number | null = null;
    let wheelPoint = { x: 0, y: 0 };

    const paintPan = () => {
      panFrame = null;
      if (!pan) return;
      pan.left = Math.max(
        0,
        Math.min(pan.maxLeft, pan.left + pan.x - pan.nextX),
      );
      pan.top = Math.max(0, Math.min(pan.maxTop, pan.top + pan.y - pan.nextY));
      viewport.scrollTo({
        left: pan.left,
        top: pan.top,
        behavior: "instant",
      });
      // Reset the baseline after clamping at an edge so reversing direction
      // responds immediately. Keep subpixel deltas instead of accumulating
      // the browser's rounded scrollLeft/scrollTop over many small moves.
      pan.x = pan.nextX;
      pan.y = pan.nextY;
    };
    const endPan = () => {
      if (panFrame !== null) cancelAnimationFrame(panFrame);
      paintPan();
      const previous = pan;
      pan = null;
      delete viewport.dataset.panning;
      if (previous && viewport.hasPointerCapture(previous.pointer))
        viewport.releasePointerCapture(previous.pointer);
    };
    const cancelZoom = () => {
      if (zoomFrame.current !== null) cancelAnimationFrame(zoomFrame.current);
      zoomFrame.current = null;
      desiredZoom.current = currentZoom.current;
      anchor.current = null;
    };
    const pointerDown = (event: PointerEvent) => {
      if (
        !(event.ctrlKey || event.metaKey) ||
        event.button !== 0 ||
        !pageBottoms.current.length ||
        viewport.dataset.translationResizing ||
        (event.target instanceof Element && event.target.closest(INTERACTIVE))
      )
        return;
      event.preventDefault();
      event.stopPropagation();
      endPan();
      cancelZoom();
      window.getSelection()?.removeAllRanges();
      pan = {
        pointer: event.pointerId,
        x: event.clientX,
        y: event.clientY,
        left: viewport.scrollLeft,
        top: viewport.scrollTop,
        nextX: event.clientX,
        nextY: event.clientY,
        maxLeft: Math.max(0, viewport.scrollWidth - viewport.clientWidth),
        maxTop: Math.max(0, viewport.scrollHeight - viewport.clientHeight),
      };
      viewport.dataset.panning = "true";
      viewport.setPointerCapture(event.pointerId);
    };
    const pointerMove = (event: PointerEvent) => {
      if (!pan || event.pointerId !== pan.pointer) return;
      event.preventDefault();
      event.stopPropagation();
      pan.nextX = event.clientX;
      pan.nextY = event.clientY;
      if (!(event.buttons & 1)) endPan();
      else if (panFrame === null) panFrame = requestAnimationFrame(paintPan);
    };
    const pointerUp = (event: PointerEvent) => {
      if (!pan || event.pointerId !== pan.pointer) return;
      event.preventDefault();
      event.stopPropagation();
      pan.nextX = event.clientX;
      pan.nextY = event.clientY;
      endPan();
    };
    const pointerCancel = (event: PointerEvent) => {
      if (!pan || event.pointerId !== pan.pointer) return;
      event.stopPropagation();
      endPan();
    };
    const commitZoom = () => {
      zoomFrame.current = null;
      const next = desiredZoom.current;
      if (next === currentZoom.current) return;
      const viewportBounds = viewport.getBoundingClientRect();
      const number = pageAtScroll(
        pageBottoms.current,
        viewport.scrollTop + wheelPoint.y - viewportBounds.top,
      );
      const row = viewport.querySelector<HTMLElement>(
        `[data-page-row="${number}"]`,
      );
      let element = row?.querySelector<HTMLElement>(".pdf-canvas-wrap");
      const translation = row?.querySelector<HTMLElement>(
        ".translation-canvas",
      );
      if (translation) {
        const bounds = translation.getBoundingClientRect();
        if (wheelPoint.x >= bounds.left && wheelPoint.x <= bounds.right)
          element = translation;
      }
      if (element) {
        const bounds = element.getBoundingClientRect();
        anchor.current = {
          element,
          zoom: next,
          x: wheelPoint.x,
          y: wheelPoint.y,
          fractionX: (wheelPoint.x - bounds.left) / bounds.width,
          fractionY: (wheelPoint.y - bounds.top) / bounds.height,
        };
      }
      onZoomChange(next);
    };
    const wheel = (event: WheelEvent) => {
      if (!(event.ctrlKey || event.metaKey) || !pageBottoms.current.length)
        return;
      // React's delegated wheel listener is passive. A native, non-passive
      // capture listener keeps browser zoom/nested translation scroll out.
      event.preventDefault();
      event.stopPropagation();
      if (!event.deltaY) return;
      endPan();
      desiredZoom.current = wheelPdfZoom(
        desiredZoom.current,
        event.deltaY,
        event.deltaMode,
        viewport.clientHeight,
      );
      wheelPoint = { x: event.clientX, y: event.clientY };
      if (zoomFrame.current === null)
        zoomFrame.current = requestAnimationFrame(commitZoom);
    };
    const key = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey) viewport.dataset.panReady = "true";
      else delete viewport.dataset.panReady;
      if (event.key === "Escape" && pan) {
        event.preventDefault();
        event.stopImmediatePropagation();
        endPan();
      }
    };
    const blur = () => {
      endPan();
      cancelZoom();
      delete viewport.dataset.panReady;
    };
    viewport.addEventListener("pointerdown", pointerDown, true);
    viewport.addEventListener("pointermove", pointerMove, true);
    viewport.addEventListener("pointerup", pointerUp, true);
    viewport.addEventListener("pointercancel", pointerCancel, true);
    viewport.addEventListener("lostpointercapture", pointerCancel, true);
    viewport.addEventListener("wheel", wheel, {
      capture: true,
      passive: false,
    });
    window.addEventListener("keydown", key, true);
    window.addEventListener("keyup", key, true);
    window.addEventListener("blur", blur);
    return () => {
      blur();
      viewport.removeEventListener("pointerdown", pointerDown, true);
      viewport.removeEventListener("pointermove", pointerMove, true);
      viewport.removeEventListener("pointerup", pointerUp, true);
      viewport.removeEventListener("pointercancel", pointerCancel, true);
      viewport.removeEventListener("lostpointercapture", pointerCancel, true);
      viewport.removeEventListener("wheel", wheel, true);
      window.removeEventListener("keydown", key, true);
      window.removeEventListener("keyup", key, true);
      window.removeEventListener("blur", blur);
    };
  }, [root, pageBottoms, onZoomChange]);

  return restoreZoomAnchor;
}
