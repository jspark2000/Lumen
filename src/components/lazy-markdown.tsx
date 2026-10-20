"use client";
import { markdownClassName } from "./markdown-styles";
import { cn } from "@/lib/utils";

import { lazy, memo, Suspense } from "react";
import { stripSourceMarkers } from "@/lib/translation-alignment";
import type { MarkdownProps } from "./markdown";

const RichMarkdown = lazy(() => import("./markdown"));

function LazyMarkdown({ children, renderImage, sourceLineCount }: MarkdownProps) {
  return (
    <Suspense
      fallback={
        <div
          className={cn(
            markdownClassName,
            "markdown-loading whitespace-pre-wrap",
          )}
        >
          {sourceLineCount !== undefined ? stripSourceMarkers(children) : children}
        </div>
      }
    >
      <RichMarkdown renderImage={renderImage} sourceLineCount={sourceLineCount}>{children}</RichMarkdown>
    </Suspense>
  );
}

export default memo(LazyMarkdown);
