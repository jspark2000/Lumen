"use client";
import { useId, useState } from "react";
import { ChevronDown, ChevronUp, MoveDiagonal2, X } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "./ui/dialog";
import { Button } from "./ui/button";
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
  const ref = useFloatingDialog(nonBlocking, collapsed);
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
        className={`modal reader-dialog ${className} ${nonBlocking ? "floating-dialog" : ""} ${collapsed ? "collapsed" : ""}`}
        onInteractOutside={(event) => {
          if (nonBlocking) event.preventDefault();
        }}
        onCloseAutoFocus={(event) => {
          if (nonBlocking) event.preventDefault();
        }}
      >
        <header
          className="modal-header"
          title={nonBlocking ? "드래그하여 이동" : undefined}
        >
          <div className="modal-heading">
            {icon && <span className="modal-icon">{icon}</span>}
            <DialogTitle>{title}</DialogTitle>
            {description && (
              <DialogDescription id={descriptionId} className="visually-hidden">
                {description}
              </DialogDescription>
            )}
          </div>
          <div className="modal-header-actions">
            {nonBlocking && (
              <Button
                variant="ghost"
                size="icon-sm"
                className="icon-button"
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
              className="icon-button"
              aria-label="모달 닫기"
              onClick={onClose}
            >
              <X size={19} />
            </Button>
          </div>
        </header>
        {children}
        {nonBlocking && (
          <>
            {(["n", "ne", "e", "s", "sw", "w", "nw"] as const).map(
              (direction) => (
                <span
                  key={direction}
                  aria-hidden="true"
                  data-resize={direction}
                  className={`floating-resize-handle floating-resize-${direction}`}
                />
              ),
            )}
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              data-resize="se"
              className="floating-resize-handle floating-resize-se"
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
