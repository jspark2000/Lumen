"use client";
import { markdownClassName } from "./markdown-styles";

import { memo, useMemo, type ReactNode } from "react";
import type { Components } from "react-markdown";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import { remarkTranslationAlignment } from "@/lib/translation-alignment";
import rehypeKatex from "rehype-katex";

export type MarkdownProps = {
  children: string;
  sourceLineCount?: number;
  renderImage?: (src?: string, alt?: string) => ReactNode;
};

function Markdown({ children, renderImage, sourceLineCount }: MarkdownProps) {
  const components = useMemo<Components>(
    () => ({
      a: ({ ...props }) => (
        <a {...props} target="_blank" rel="noopener noreferrer" />
      ),
      ...(renderImage
        ? {
            img: ({ src, alt }) =>
              renderImage(typeof src === "string" ? src : undefined, alt),
          }
        : {}),
    }),
    [renderImage],
  );
  return (
    <div className={markdownClassName}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm, remarkMath, ...(sourceLineCount !== undefined
          ? [[remarkTranslationAlignment, { lineCount: sourceLineCount }] as [typeof remarkTranslationAlignment, { lineCount: number }]]
          : [])]}
        rehypePlugins={[rehypeKatex]}
        components={components}
      >
        {children}
      </ReactMarkdown>
    </div>
  );
}

// Streaming one answer must not reparse every earlier answer or saved page.
export default memo(Markdown);
