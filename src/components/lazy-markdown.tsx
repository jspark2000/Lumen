"use client";

import { lazy, memo, Suspense } from "react";
import type { MarkdownProps } from "./markdown";

const RichMarkdown = lazy(() => import("./markdown"));

function LazyMarkdown({ children, renderImage }: MarkdownProps) {
  return (
    <Suspense
      fallback={<div className="markdown markdown-loading">{children}</div>}
    >
      <RichMarkdown renderImage={renderImage}>{children}</RichMarkdown>
    </Suspense>
  );
}

export default memo(LazyMarkdown);
