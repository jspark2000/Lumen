"use client";

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
  type RefObject,
} from "react";
import {
  clampTranslationWidth,
  readTranslationWidth,
  TRANSLATION_WIDTH_KEY,
} from "@/lib/translation-visuals";

type Drag = {
  pointer: number;
  handle: HTMLDivElement;
  x: number;
  base: number;
  before: number;
  next: number;
};

export function useTranslationWidth(
  root: RefObject<HTMLDivElement | null>,
  width: number,
  open: boolean,
) {
  const [ratio, setRatio] = useState(1);
  const currentWidth = useRef(width);
  const currentRatio = useRef(ratio);
  const drag = useRef<Drag | null>(null);
  const frame = useRef<number | null>(null);
  useLayoutEffect(() => {
    currentWidth.current = width;
    currentRatio.current = ratio;
  }, [width, ratio]);
  useEffect(() => {
    try {
      setRatio(
        readTranslationWidth(localStorage.getItem(TRANSLATION_WIDTH_KEY)),
      );
    } catch {
      /* Storage may be disabled. */
    }
  }, []);

  const paint = useCallback(
    (value: number) => {
      root.current?.style.setProperty(
        "--translation-width",
        `${currentWidth.current * value}px`,
      );
      drag.current?.handle.setAttribute(
        "aria-valuenow",
        String(Math.round(value * 100)),
      );
    },
    [root],
  );
  const clearDrag = useCallback(() => {
    if (frame.current !== null) cancelAnimationFrame(frame.current);
    frame.current = null;
    const previous = drag.current;
    drag.current = null;
    if (root.current) delete root.current.dataset.translationResizing;
    if (previous?.handle.hasPointerCapture(previous.pointer))
      previous.handle.releasePointerCapture(previous.pointer);
    return previous;
  }, [root]);
  const cancel = useCallback(() => {
    const previous = clearDrag();
    if (previous) {
      paint(previous.before);
      previous.handle.setAttribute(
        "aria-valuenow",
        String(Math.round(previous.before * 100)),
      );
    }
  }, [clearDrag, paint]);
  const commit = useCallback(
    (value: number) => {
      const next = clampTranslationWidth(value);
      currentRatio.current = next;
      paint(next);
      setRatio(next);
      try {
        localStorage.setItem(TRANSLATION_WIDTH_KEY, JSON.stringify(next));
      } catch {
        /* Session-only when storage is unavailable. */
      }
    },
    [paint],
  );
  useEffect(() => {
    if (!open) cancel();
  }, [open, cancel]);
  useEffect(() => {
    if (drag.current && drag.current.base !== width) cancel();
  }, [width, cancel]);
  useEffect(() => {
    const key = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape" || !drag.current) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      cancel();
    };
    window.addEventListener("keydown", key, true);
    return () => {
      window.removeEventListener("keydown", key, true);
      cancel();
    };
  }, [cancel]);

  const onResizeStart = useCallback(
    (event: PointerEvent<HTMLDivElement>) => {
      if (event.button !== 0) return;
      event.preventDefault();
      cancel();
      event.currentTarget.focus({ preventScroll: true });
      drag.current = {
        pointer: event.pointerId,
        handle: event.currentTarget,
        x: event.clientX + (root.current?.scrollLeft || 0),
        base: currentWidth.current,
        before: currentRatio.current,
        next: currentRatio.current,
      };
      event.currentTarget.setPointerCapture(event.pointerId);
      if (root.current) root.current.dataset.translationResizing = "true";
    },
    [root, cancel],
  );
  const onResizeMove = useCallback(
    (event: PointerEvent<HTMLDivElement>) => {
      const current = drag.current;
      if (!current || current.pointer !== event.pointerId) return;
      current.next = clampTranslationWidth(
        current.before +
          (event.clientX + (root.current?.scrollLeft || 0) - current.x) /
            current.base,
      );
      if (frame.current === null)
        frame.current = requestAnimationFrame(() => {
          frame.current = null;
          if (drag.current) paint(drag.current.next);
        });
    },
    [root, paint],
  );
  const onResizeEnd = useCallback(
    (event: PointerEvent<HTMLDivElement>) => {
      if (drag.current?.pointer !== event.pointerId) return;
      const previous = clearDrag();
      if (previous) commit(previous.next);
    },
    [clearDrag, commit],
  );
  const onResizeCancel = useCallback(() => cancel(), [cancel]);
  const onResetWidth = useCallback(() => {
    cancel();
    commit(1);
  }, [cancel, commit]);
  const onResizeKey = useCallback(
    (event: KeyboardEvent<HTMLDivElement>) => {
      if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key))
        return;
      event.preventDefault();
      cancel();
      if (event.key === "Home") commit(1);
      else if (event.key === "End") commit(2.5);
      else
        commit(
          currentRatio.current +
            ((event.key === "ArrowRight" ? 1 : -1) *
              (event.shiftKey ? 32 : 8)) /
              currentWidth.current,
        );
    },
    [cancel, commit],
  );
  return {
    ratio,
    onResizeStart,
    onResizeMove,
    onResizeEnd,
    onResizeCancel,
    onResizeKey,
    onResetWidth,
  };
}
