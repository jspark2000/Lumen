"use client";

import { useEffect, useRef } from "react";
import { useWindowSurface } from "./detached-window";
import { GripVertical } from "lucide-react";

const STORAGE_KEY = "lumen-assistant-width";
const DEFAULT_WIDTH = 374;
const MIN_WIDTH = 320;
const MAX_WIDTH = 760;

export default function AssistantWidthHandle() {
  const { detached } = useWindowSurface();
  const handleRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handle = handleRef.current;
    const columns = handle?.closest<HTMLElement>(".reader-columns");
    if (detached || !handle || !columns) return;
    let preferred = DEFAULT_WIDTH;
    try {
      const saved: unknown = JSON.parse(
        localStorage.getItem(STORAGE_KEY) || "null",
      );
      if (typeof saved === "number" && Number.isFinite(saved))
        preferred = Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, saved));
    } catch {
      /* Keep the default when storage is unavailable or corrupt. */
    }
    let width = preferred;
    let containerWidth = columns.clientWidth;
    let drag: {
      pointer: number;
      x: number;
      before: number;
      next: number;
    } | null = null;
    let frame: number | null = null;
    const maximum = () =>
      Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, columns.clientWidth - 320));
    const clamp = (value: number) =>
      Math.round(Math.min(maximum(), Math.max(MIN_WIDTH, value)));
    const paint = (value: number) => {
      width = clamp(value);
      columns.style.setProperty("--panel-width", `${width}px`);
      handle.setAttribute("aria-valuenow", String(width));
      handle.setAttribute("aria-valuemax", String(maximum()));
      handle.setAttribute("aria-valuetext", `${width}픽셀`);
    };
    const finish = (commit: boolean) => {
      const previous = drag;
      drag = null;
      if (frame !== null) cancelAnimationFrame(frame);
      frame = null;
      delete columns.dataset.assistantResizing;
      if (!previous) return;
      paint(commit ? previous.next : previous.before);
      if (handle.hasPointerCapture(previous.pointer))
        handle.releasePointerCapture(previous.pointer);
      if (commit) save(width);
    };
    const save = (value: number) => {
      preferred = value;
      try {
        localStorage.setItem(STORAGE_KEY, String(value));
      } catch {
        /* Session-only. */
      }
    };
    const commit = (value: number) => {
      finish(false);
      paint(value);
      save(width);
    };
    const start = (event: PointerEvent) => {
      if (event.button !== 0 || !event.isPrimary) return;
      event.preventDefault();
      finish(false);
      handle.focus({ preventScroll: true });
      drag = {
        pointer: event.pointerId,
        x: event.clientX,
        before: width,
        next: width,
      };
      handle.setPointerCapture(event.pointerId);
      columns.dataset.assistantResizing = "true";
    };
    const move = (event: PointerEvent) => {
      if (!drag || drag.pointer !== event.pointerId) return;
      drag.next = clamp(drag.before + drag.x - event.clientX);
      if (frame === null)
        frame = requestAnimationFrame(() => {
          frame = null;
          if (drag) paint(drag.next);
        });
    };
    const end = (event: PointerEvent) => {
      if (drag?.pointer === event.pointerId) {
        move(event);
        finish(true);
      }
    };
    const cancel = () => finish(false);
    const reset = () => commit(DEFAULT_WIDTH);
    const key = (event: KeyboardEvent) => {
      if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key))
        return;
      event.preventDefault();
      const value =
        event.key === "Home"
          ? DEFAULT_WIDTH
          : event.key === "End"
            ? maximum()
            : width +
              (event.key === "ArrowLeft" ? 1 : -1) * (event.shiftKey ? 48 : 16);
      commit(value);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || !drag) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      cancel();
    };
    const observer = new ResizeObserver(() => {
      if (containerWidth === columns.clientWidth) return;
      containerWidth = columns.clientWidth;
      cancel();
      // Keep the preferred width so enlarging the window restores it.
      paint(preferred);
    });
    paint(preferred);
    observer.observe(columns);
    handle.addEventListener("pointerdown", start);
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", end);
    handle.addEventListener("pointercancel", cancel);
    handle.addEventListener("lostpointercapture", cancel);
    handle.addEventListener("dblclick", reset);
    handle.addEventListener("keydown", key);
    window.addEventListener("keydown", escape, true);
    window.addEventListener("blur", cancel);
    return () => {
      cancel();
      observer.disconnect();
      columns.style.removeProperty("--panel-width");
      handle.removeEventListener("pointerdown", start);
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", end);
      handle.removeEventListener("pointercancel", cancel);
      handle.removeEventListener("lostpointercapture", cancel);
      handle.removeEventListener("dblclick", reset);
      handle.removeEventListener("keydown", key);
      window.removeEventListener("keydown", escape, true);
      window.removeEventListener("blur", cancel);
    };
  }, [detached]);

  return (
    <div
      ref={handleRef}
      role="separator"
      tabIndex={0}
      aria-orientation="vertical"
      aria-label="오른쪽 사이드바 너비 조절"
      aria-controls="assistant-panel"
      aria-valuemin={MIN_WIDTH}
      aria-valuemax={MAX_WIDTH}
      aria-valuenow={DEFAULT_WIDTH}
      title="드래그로 너비 조절 · 더블 클릭으로 초기화"
      className="assistant-width-handle absolute left-0 inset-y-0 z-10 w-2.5 flex items-center justify-center cursor-col-resize touch-none select-none text-muted-foreground/50 hover:bg-primary/10 hover:text-primary focus-visible:bg-primary/10 focus-visible:text-primary focus-visible:outline-none mobile:hidden"
    >
      <GripVertical size={12} className="shrink-0" />
    </div>
  );
}
