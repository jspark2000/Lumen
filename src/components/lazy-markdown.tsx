"use client";
import { markdownClassName } from "./markdown-styles";
import { cn } from "@/lib/utils";

import { lazy, memo, Suspense } from "react";
import type { MarkdownProps } from "./markdown";

const RichMarkdown = lazy(() => import("./markdown"));

function LazyMarkdown({ children, renderImage }: MarkdownProps) {
  return (
    <Suspense
      fallback={
        <div
          className={cn(
            markdownClassName,
            "markdown-loading whitespace-pre-wrap",
          )}
        >
          {children}
        </div>
      }
    >
      <RichMarkdown renderImage={renderImage}>{children}</RichMarkdown>
    </Suspense>
  );
}

export default memo(LazyMarkdown);
