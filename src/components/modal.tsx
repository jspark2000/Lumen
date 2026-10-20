"use client";
import {
  iconButtonClassName,
  floatingResizeHandleClassName,
} from "./reader-styles";
import { cn } from "@/lib/utils";
import { useId, useState } from "react";
import { ChevronDown, ChevronUp, MoveDiagonal2, X } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "./ui/dialog";
import { Button } from "./ui/button";
import { useWindowSurface } from "./detached-window";
import { useFloatingDialog } from "./use-floating-dialog";

export default function Modal({
  title,
  description,
  children,
  onClose,
  className = "",
  icon,
  nonBlocking = false,
}: {
  title: string;
  description?: string;
  children: React.ReactNode;
  onClose: () => void;
  className?: string;
  icon?: React.ReactNode;
  nonBlocking?: boolean;
}) {
  const [collapsed, setCollapsed] = useState(false);
  const descriptionId = useId();
  const { detached } = useWindowSurface();
  const floating = nonBlocking && !detached;
  const ref = useFloatingDialog(floating, collapsed);
  return (
    <Dialog
      open
      modal={!nonBlocking}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent
        ref={ref}
        showCloseButton={false}
        showOverlay={!nonBlocking}
        aria-describedby={description ? descriptionId : undefined}
        className={cn(
          "modal w-162.5 max-h-[min(860px,_calc(100dvh_-_64px))] flex flex-col rounded-[13px] bg-background border border-solid border-[#ffffff40] shadow-[0_20px_80px_#1b1b1b35] animate-reader-fade",
          "overflow-hidden outline-none",
          "mobile:max-h-[calc(100dvh_-_24px)] mobile:rounded-[10px]",
          "reader-dialog fixed z-101 p-0 gap-0 max-w-[calc(100vw_-_32px)]",
          "[translate:none]",
          "[&:not(.floating-dialog):not(.detached-dialog)]:left-[50%] [&:not(.floating-dialog):not(.detached-dialog)]:top-[50%]",
          "[&:not(.floating-dialog):not(.detached-dialog)]:[translate:none]",
          "[&:not(.floating-dialog):not(.detached-dialog)]:[transform:translate(-50%,_-50%)]!",
          "[&:not(.floating-dialog):not(.detached-dialog)]:animate-none",
          "[&.floating-dialog]:top-auto [&.floating-dialog]:left-auto [&.floating-dialog]:right-5 [&.floating-dialog]:bottom-5 [&.floating-dialog]:w-117.5 [&.floating-dialog]:max-w-[calc(100vw_-_16px)]",
          "[&.floating-dialog]:max-h-[min(720px,_78dvh)] [&.floating-dialog]:transform-none [&.floating-dialog]:z-80 [&.floating-dialog]:border [&.floating-dialog]:border-solid [&.floating-dialog]:border-border",
          "[&.floating-dialog]:shadow-[0_12px_48px_#0003] [&.floating-dialog]:animate-none [&.floating-dialog]:transition-none",
          "[&.floating-dialog[data-resized='true']]:max-h-[calc(100dvh_-_16px)]",
          "mobile:[&.floating-dialog]:w-[min(470px,_calc(100vw_-_24px))] mobile:[&.floating-dialog]:right-3 mobile:[&.floating-dialog]:bottom-3 mobile:[&.floating-dialog]:max-h-[72dvh]",
          "sm:max-w-[calc(100vw_-_32px)]",
          className,
          detached && "detached-dialog",
          floating
            ? cn(
                "floating-dialog",
                "[&[data-gesture='drag']]:[will-change:transform]",
                "[&[data-gesture='drag']_.modal-header]:cursor-grabbing",
                "[&_.explanation-body]:overscroll-contain",
                "[&_.modal-header]:py-3 [&_.modal-header]:px-4 [&_.modal-header]:cursor-grab [&_.modal-header]:touch-none [&_.modal-header]:select-none",
                "[&_.modal-header:active]:cursor-grabbing",
                "[&.collapsed_>_:not(.modal-header)]:hidden",
                "[&.collapsed_.modal-header]:border-b-0",
              )
            : "",
          floating && collapsed ? "collapsed" : "",
        )}
        onInteractOutside={(event) => {
          if (nonBlocking) event.preventDefault();
        }}
        onCloseAutoFocus={(event) => {
          if (nonBlocking) event.preventDefault();
        }}
      >
        <header
          className={cn(
            "modal-header border-0 flex justify-between items-center py-3.5 px-5 border-b-1 border-solid border-b-border shrink-0 gap-[15px]",
            "[&_h2]:text-[15px] [&_h2]:font-[550] [&_h2]:m-0",
            "mobile:py-3 mobile:px-4",
          )}
          title={floating ? "드래그하여 이동" : undefined}
        >
          <div className="modal-heading flex items-center gap-2.5 min-w-0">
            {icon && (
              <span className="modal-icon w-6.5 h-6.5 text-subtle grid place-items-center shrink-0">
                {icon}
              </span>
            )}
            <DialogTitle>{title}</DialogTitle>
            {description && (
              <DialogDescription
                id={descriptionId}
                className="visually-hidden sr-only"
              >
                {description}
              </DialogDescription>
            )}
          </div>
          <div className="modal-header-actions flex gap-[3px] shrink-0">
            {floating && (
              <Button
                variant="ghost"
                size="icon-sm"
                className={iconButtonClassName}
                aria-label={collapsed ? "설명 창 펼치기" : "설명 창 접기"}
                onClick={() => setCollapsed(!collapsed)}
              >
                {collapsed ? (
                  <ChevronUp size={18} />
                ) : (
                  <ChevronDown size={18} />
                )}
              </Button>
            )}
            <Button
              variant="ghost"
              size="icon-sm"
              className={iconButtonClassName}
              aria-label="모달 닫기"
              onClick={onClose}
            >
              <X size={19} />
            </Button>
          </div>
        </header>
        {children}
        {floating && (
          <>
            {(["n", "ne", "e", "s", "sw", "w", "nw"] as const).map(
              (direction) => (
                <span
                  key={direction}
                  aria-hidden="true"
                  data-resize={direction}
                  className={cn(
                    floatingResizeHandleClassName,
                    `floating-resize-${direction}`,
                  )}
                />
              ),
            )}
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              data-resize="se"
              className={cn(
                floatingResizeHandleClassName,
                "floating-resize-se",
              )}
              aria-label="설명 창 크기 조절"
              title="끌어서 크기 조절 · 방향키 8px · Shift+방향키 32px"
            >
              <MoveDiagonal2 size={14} aria-hidden="true" />
            </Button>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
