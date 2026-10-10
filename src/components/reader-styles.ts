import { cn } from "@/lib/utils";

// Semantic class hooks are also used by navigation and browser checks.
export const iconButtonClassName = cn(
  "icon-button",
  "inline-flex items-center justify-center w-[29px] h-[29px] rounded-[6px] text-subtle shrink-0",
  "[&:hover:not(:disabled)]:text-primary [&:hover:not(:disabled)]:bg-accent",
  "[&.selected]:text-primary [&.selected]:bg-accent",
);

export const primaryButtonClassName = cn(
  "primary-button",
  "inline-flex gap-2 items-center justify-center py-[11px] px-[17px] rounded-[7px] bg-primary text-white text-[12px] font-[550]",
  "[&:hover:not(:disabled)]:bg-primary-hover",
);

export const secondaryButtonClassName = cn(
  "secondary-button",
  "inline-flex items-center justify-center py-2 px-[11px] border border-solid border-border bg-background rounded-[6px] text-[11px]",
  "[&:hover]:bg-accent [&:hover]:text-primary",
);

export const documentLoadingClassName = cn(
  "document-loading",
  "flex flex-col items-center justify-center min-h-95 text-center text-primary p-7.5",
  "[&_p]:text-[13px] [&_p]:mt-5 [&_p]:mr-0 [&_p]:mb-2 [&_p]:ml-0",
  "[&_span]:text-muted-foreground [&_span]:text-[11px]",
);

export const floatingResizeHandleClassName = cn(
  "floating-resize-handle",
  "absolute z-2 touch-none select-none",
  "[&[data-resize=n]]:left-4.5 [&[data-resize=n]]:right-4.5 [&[data-resize=n]]:h-2 [&[data-resize=n]]:cursor-ns-resize [&[data-resize=n]]:top-0",
  "[&[data-resize=s]]:left-4.5 [&[data-resize=s]]:right-4.5 [&[data-resize=s]]:h-2 [&[data-resize=s]]:cursor-ns-resize [&[data-resize=s]]:bottom-0",
  "[&[data-resize=e]]:top-4.5 [&[data-resize=e]]:bottom-4.5 [&[data-resize=e]]:w-2 [&[data-resize=e]]:cursor-ew-resize [&[data-resize=e]]:right-0",
  "[&[data-resize=w]]:top-4.5 [&[data-resize=w]]:bottom-4.5 [&[data-resize=w]]:w-2 [&[data-resize=w]]:cursor-ew-resize [&[data-resize=w]]:left-0",
  "[&[data-resize=ne]]:w-4.5 [&[data-resize=ne]]:h-4.5 [&[data-resize=ne]]:top-0 [&[data-resize=ne]]:right-0 [&[data-resize=ne]]:cursor-nesw-resize",
  "[&[data-resize=nw]]:w-4.5 [&[data-resize=nw]]:h-4.5 [&[data-resize=nw]]:top-0 [&[data-resize=nw]]:left-0 [&[data-resize=nw]]:cursor-nwse-resize",
  "[&[data-resize=se]]:w-5.5 [&[data-resize=se]]:h-5.5 [&[data-resize=se]]:right-0 [&[data-resize=se]]:bottom-0 [&[data-resize=se]]:grid [&[data-resize=se]]:place-items-center [&[data-resize=se]]:cursor-nwse-resize [&[data-resize=se]]:text-muted-foreground [&[data-resize=se]]:[border-radius:5px_0_0]",
  "[&[data-resize=sw]]:w-4.5 [&[data-resize=sw]]:h-4.5 [&[data-resize=sw]]:bottom-0 [&[data-resize=sw]]:left-0 [&[data-resize=sw]]:cursor-nesw-resize",
  "[&[data-resize=se]:hover]:text-foreground [&[data-resize=se]:hover]:bg-accent",
  "[&[data-resize=se]:focus-visible]:text-foreground [&[data-resize=se]:focus-visible]:bg-accent [&[data-resize=se]:focus-visible]:[outline:2px_solid_var(--purple)] [&[data-resize=se]:focus-visible]:outline-offset-[-2px]",
);
