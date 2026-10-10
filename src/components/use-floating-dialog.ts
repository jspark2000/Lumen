"use client";

import { useLayoutEffect, useRef, useState } from "react";

type Rect = { left: number; top: number; width: number; height: number };
type Direction = "n" | "ne" | "e" | "se" | "s" | "sw" | "w" | "nw";
type Gesture = {
  pointerId: number;
  target: HTMLElement;
  direction: Direction | null;
  x: number;
  y: number;
  start: Rect;
  pending: Rect;
};

const gutter = 8;
const bound = (value: number, min: number, max: number) =>
  Math.max(min, Math.min(value, Math.max(min, max)));
const limits = () => ({
  width: window.innerWidth - gutter * 2,
  height: window.innerHeight - gutter * 2,
  minWidth: Math.min(340, window.innerWidth - gutter * 2),
  minHeight: Math.min(280, window.innerHeight - gutter * 2),
});

function resize(
  start: Rect,
  dx: number,
  dy: number,
  direction: Direction,
): Rect {
  const { width, height, minWidth, minHeight } = limits();
  const next = { ...start };
  if (direction.includes("e")) {
    next.width = bound(start.width + dx, minWidth, width + gutter - start.left);
  }
  if (direction.includes("s")) {
    next.height = bound(
      start.height + dy,
      minHeight,
      height + gutter - start.top,
    );
  }
  if (direction.includes("w")) {
    next.left = bound(
      start.left + dx,
      gutter,
      start.left + start.width - minWidth,
    );
    next.width = start.left + start.width - next.left;
  }
  if (direction.includes("n")) {
    next.top = bound(
      start.top + dy,
      gutter,
      start.top + start.height - minHeight,
    );
    next.height = start.top + start.height - next.top;
  }
  return next;
}

/** Geometry is DOM-owned: pointer movement never re-renders Markdown or KaTeX. */
export function useFloatingDialog(enabled: boolean, collapsed: boolean) {
  // Radix mounts its portal after the parent's first layout effect.
  const [node, setNode] = useState<HTMLDivElement | null>(null);
  const position = useRef<{ left: number; top: number } | null>(null);
  const size = useRef<{ width: number; height: number } | null>(null);

  useLayoutEffect(() => {
    if (!enabled || !node) return;
    let gesture: Gesture | null = null;
    let frame: number | null = null;

    const writePosition = (rect: { left: number; top: number }) => {
      position.current = { left: rect.left, top: rect.top };
      node.style.left = `${rect.left}px`;
      node.style.top = `${rect.top}px`;
      node.style.right = "auto";
      node.style.bottom = "auto";
    };
    const writeSize = (rect: { width: number; height: number }) => {
      size.current = { width: rect.width, height: rect.height };
      node.dataset.resized = "true";
      node.style.width = `${rect.width}px`;
      node.style.height = collapsed ? "auto" : `${rect.height}px`;
    };
    const clampToViewport = () => {
      if (gesture) return;
      if (size.current) {
        const { width, height, minWidth, minHeight } = limits();
        writeSize({
          width: bound(size.current.width, minWidth, width),
          height: bound(size.current.height, minHeight, height),
        });
      }
      if (position.current) {
        const box = node.getBoundingClientRect();
        writePosition({
          left: bound(
            position.current.left,
            gutter,
            window.innerWidth - box.width - gutter,
          ),
          top: bound(
            position.current.top,
            gutter,
            window.innerHeight - box.height - gutter,
          ),
        });
      }
    };
    const paint = () => {
      frame = null;
      if (!gesture) return;
      const { pending, start, direction } = gesture;
      if (direction) {
        writePosition(pending);
        writeSize(pending);
      } else {
        // Only a compositor transform on drag; no layout reads in pointermove.
        node.style.transform = `translate3d(${pending.left - start.left}px, ${pending.top - start.top}px, 0)`;
      }
    };
    const finish = () => {
      if (!gesture) return;
      if (frame !== null) cancelAnimationFrame(frame);
      paint();
      const previous = gesture;
      gesture = null;
      writePosition(previous.pending);
      node.style.transform = "";
      delete node.dataset.gesture;
      if (previous.target.hasPointerCapture(previous.pointerId)) {
        previous.target.releasePointerCapture(previous.pointerId);
      }
      clampToViewport();
    };
    const pointerDown = (event: PointerEvent) => {
      if (event.button !== 0 || !event.isPrimary || gesture) return;
      const target = event.target as HTMLElement;
      const handle = target.closest<HTMLElement>("[data-resize]");
      const header = target.closest<HTMLElement>(".modal-header");
      if (
        (!handle && (!header || target.closest("button, a, input"))) ||
        (handle && collapsed)
      )
        return;
      clampToViewport();
      const box = node.getBoundingClientRect();
      const start = {
        left: box.left,
        top: box.top,
        width: box.width,
        height: box.height,
      };
      const captureTarget = (handle || header)!;
      gesture = {
        pointerId: event.pointerId,
        target: captureTarget,
        direction: handle ? (handle.dataset.resize as Direction) : null,
        x: event.clientX,
        y: event.clientY,
        start,
        pending: start,
      };
      writePosition(start);
      node.dataset.gesture = handle ? "resize" : "drag";
      captureTarget.setPointerCapture(event.pointerId);
      event.preventDefault();
    };
    const pointerMove = (event: PointerEvent) => {
      if (!gesture || event.pointerId !== gesture.pointerId) return;
      const { start, direction } = gesture;
      const dx = event.clientX - gesture.x;
      const dy = event.clientY - gesture.y;
      gesture.pending = direction
        ? resize(start, dx, dy, direction)
        : {
            ...start,
            left: bound(
              start.left + dx,
              gutter,
              window.innerWidth - start.width - gutter,
            ),
            top: bound(
              start.top + dy,
              gutter,
              window.innerHeight - start.height - gutter,
            ),
          };
      // Coalesce high-frequency events into at most one visual update per frame.
      if (frame === null) frame = requestAnimationFrame(paint);
    };
    const pointerUp = (event: PointerEvent) => {
      if (event.pointerId !== gesture?.pointerId) return;
      pointerMove(event);
      finish();
    };
    const pointerCancel = (event: PointerEvent) => {
      if (event.pointerId === gesture?.pointerId) finish();
    };
    const keyDown = (event: KeyboardEvent) => {
      if (
        collapsed ||
        gesture ||
        !(event.target as HTMLElement).closest("[data-resize]")
      )
        return;
      const step = event.shiftKey ? 32 : 8;
      const delta: Record<string, [number, number]> = {
        ArrowLeft: [-step, 0],
        ArrowRight: [step, 0],
        ArrowUp: [0, -step],
        ArrowDown: [0, step],
      };
      if (!delta[event.key]) return;
      event.preventDefault();
      const box = node.getBoundingClientRect();
      const start = {
        left: box.left,
        top: box.top,
        width: box.width,
        height: box.height,
      };
      const [dx, dy] = delta[event.key];
      const next = resize(start, dx, dy, "se");
      writePosition(next);
      writeSize(next);
      clampToViewport();
    };
    const viewportResize = () => {
      finish();
      clampToViewport();
    };
    clampToViewport();
    // Account for answer streaming, fonts, and collapse/expand changing auto height.
    const observer = new ResizeObserver(clampToViewport);
    observer.observe(node);
    node.addEventListener("pointerdown", pointerDown);
    node.addEventListener("pointermove", pointerMove);
    node.addEventListener("pointerup", pointerUp);
    node.addEventListener("pointercancel", pointerCancel);
    node.addEventListener("lostpointercapture", pointerCancel);
    node.addEventListener("keydown", keyDown);
    window.addEventListener("resize", viewportResize);
    window.addEventListener("blur", finish);
    return () => {
      observer.disconnect();
      node.removeEventListener("pointerdown", pointerDown);
      node.removeEventListener("pointermove", pointerMove);
      node.removeEventListener("pointerup", pointerUp);
      node.removeEventListener("pointercancel", pointerCancel);
      node.removeEventListener("lostpointercapture", pointerCancel);
      node.removeEventListener("keydown", keyDown);
      window.removeEventListener("resize", viewportResize);
      window.removeEventListener("blur", finish);
      finish();
    };
  }, [enabled, collapsed, node]);

  return setNode;
}
