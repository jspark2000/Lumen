"use client";
import { cn } from "@/lib/utils";
import { useEffect, useMemo } from "react";
import { Languages, MessageCircle, Sparkles } from "lucide-react";
import { Popover, PopoverAnchor, PopoverContent } from "./ui/popover";
import { Button } from "./ui/button";
export type SelectedPassage = {
  text: string;
  page: number;
  origin?: "translation";
  sourceText?: string;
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
    root?.addEventListener("scroll", onDismiss, true);
    window.addEventListener("resize", onDismiss);
    return () => {
      root?.removeEventListener("scroll", onDismiss, true);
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
        className={cn(
          "selection-actions flex gap-[3px] w-max p-[5px] border border-solid border-border bg-background text-foreground rounded-[9px] shadow-[0_5px_25px_#0002] z-150",
          "[&_button]:flex [&_button]:items-center [&_button]:gap-1.5 [&_button]:py-2 [&_button]:px-[11px] [&_button]:text-[12px]",
          "mobile:[&_button]:text-[11px] mobile:[&_button]:py-[7px] mobile:[&_button]:px-[9px]",
        )}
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
        ).filter(({ id }) => selection.origin !== "translation" || id !== "translate").map(({ id, label, icon: Icon }) => (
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
