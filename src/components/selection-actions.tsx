"use client";
import { useEffect, useMemo } from "react";
import { Languages, MessageCircle, Sparkles } from "lucide-react";
import { Popover, PopoverAnchor, PopoverContent } from "./ui/popover";
import { Button } from "./ui/button";
export type SelectedPassage = {
  text: string;
  page: number;
  bounds: { left: number; top: number; bottom: number; width: number };
};
export default function SelectionActions({
  selection,
  onChoose,
  onDismiss,
}: {
  selection: SelectedPassage;
  onChoose: (intent: "explain" | "chat" | "translate") => void;
  onDismiss: () => void;
}) {
  const anchor = useMemo(
    () => ({
      current: {
        getBoundingClientRect: () =>
          new DOMRect(
            selection.bounds.left,
            selection.bounds.top,
            selection.bounds.width,
            selection.bounds.bottom - selection.bounds.top,
          ),
      },
    }),
    [selection],
  );
  useEffect(() => {
    const root = document.querySelector(".pdf-scroll");
    root?.addEventListener("scroll", onDismiss);
    window.addEventListener("resize", onDismiss);
    return () => {
      root?.removeEventListener("scroll", onDismiss);
      window.removeEventListener("resize", onDismiss);
    };
  }, [onDismiss]);
  return (
    <Popover
      open
      modal={false}
      onOpenChange={(open) => {
        if (!open) onDismiss();
      }}
    >
      <PopoverAnchor virtualRef={anchor} />
      <PopoverContent
        role="toolbar"
        aria-label="선택한 문장 작업"
        className="selection-actions"
        side="bottom"
        sideOffset={8}
        collisionPadding={10}
        onOpenAutoFocus={(event) => event.preventDefault()}
        onCloseAutoFocus={(event) => event.preventDefault()}
        onPointerDown={(event) => event.preventDefault()}
      >
        {(
          [
            { id: "explain", label: "쉬운 설명", icon: Sparkles },
            { id: "chat", label: "질문하기", icon: MessageCircle },
            { id: "translate", label: "번역", icon: Languages },
          ] as const
        ).map(({ id, label, icon: Icon }) => (
          <Button
            variant="ghost"
            size="sm"
            key={id}
            onClick={() => onChoose(id)}
          >
            <Icon size={14} />
            {label}
          </Button>
        ))}
      </PopoverContent>
    </Popover>
  );
}
