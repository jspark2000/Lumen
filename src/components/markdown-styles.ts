import { cn } from "@/lib/utils";

// Apply only to generated answers, including their streaming fallback.
// The existing Markdown palette continues to apply in dark mode.
export const answerMarkdownClassName = cn(
  "not-dark:[&_.markdown]:text-black",
  "not-dark:[&_.markdown_:is(h1,h2,h3,h4,h5,h6,strong,blockquote,code,table)]:text-black",
);

// Semantic class hooks are also used by navigation and browser checks.
export const markdownClassName = cn(
  "markdown",
  "wrap-anywhere text-[12px] text-subtle leading-[1.9]",
  "[&_p]:mt-0 [&_p]:mr-0 [&_p]:mb-3 [&_p]:ml-0",
  "[&_p:last-child]:mb-0",
  "[&_h1]:text-[1.35em] [&_h1]:text-foreground [&_h1]:mt-5.5 [&_h1]:mr-0 [&_h1]:mb-[9px] [&_h1]:ml-0 [&_h1]:font-semibold [&_h1]:leading-[1.7]",
  "[&_h2]:text-[1.35em] [&_h2]:text-foreground [&_h2]:mt-5.5 [&_h2]:mr-0 [&_h2]:mb-[9px] [&_h2]:ml-0 [&_h2]:font-semibold [&_h2]:leading-[1.7]",
  "[&_h3]:text-[1.15em] [&_h3]:text-foreground [&_h3]:mt-5.5 [&_h3]:mr-0 [&_h3]:mb-[9px] [&_h3]:ml-0 [&_h3]:font-semibold [&_h3]:leading-[1.7]",
  "[&_h4]:text-[14px] [&_h4]:text-foreground [&_h4]:mt-5.5 [&_h4]:mr-0 [&_h4]:mb-[9px] [&_h4]:ml-0 [&_h4]:font-semibold [&_h4]:leading-[1.7]",
  "[&_h1:first-child]:mt-0",
  "[&_h2:first-child]:mt-0",
  "[&_h3:first-child]:mt-0",
  "[&_ul]:pl-[19px] [&_ul]:mt-[9px] [&_ul]:mr-0 [&_ul]:mb-[13px] [&_ul]:ml-0",
  "[&_ol]:pl-[19px] [&_ol]:mt-[9px] [&_ol]:mr-0 [&_ol]:mb-[13px] [&_ol]:ml-0",
  "[&_li]:my-[5px] [&_li]:mx-0",
  "[&_strong]:font-semibold [&_strong]:text-foreground",
  "[&_blockquote]:border-0 [&_blockquote]:my-[13px] [&_blockquote]:mx-0 [&_blockquote]:border-l-[2px] [&_blockquote]:border-solid [&_blockquote]:border-l-[#b1b1b1] [&_blockquote]:py-0.5 [&_blockquote]:px-3 [&_blockquote]:text-muted-foreground",
  "[&_code]:text-[0.9em] [&_code]:text-primary [&_code]:bg-accent [&_code]:rounded-[3px] [&_code]:py-0.5 [&_code]:px-1",
  "[&_pre]:p-3 [&_pre]:overflow-auto [&_pre]:bg-accent [&_pre]:rounded-[6px]",
  "[&_pre_code]:p-0",
  "[&_a]:text-primary [&_a]:decoration-[#c1c1c1] [&_a]:underline-offset-[3px]",
  "[&_table]:block [&_table]:w-max [&_table]:max-w-full [&_table]:overflow-auto [&_table]:border-collapse [&_table]:text-[0.9em] [&_table]:my-3.5 [&_table]:mx-0",
  "[&_td]:border [&_td]:border-solid [&_td]:border-border [&_td]:py-1.5 [&_td]:px-[9px] [&_td]:text-left",
  "[&_th]:border [&_th]:border-solid [&_th]:border-border [&_th]:py-1.5 [&_th]:px-[9px] [&_th]:text-left [&_th]:bg-accent [&_th]:font-[550]",
  "[&_hr]:border-0 [&_hr]:border-t-1 [&_hr]:border-solid [&_hr]:border-t-border [&_hr]:my-5 [&_hr]:mx-0",
  "[&_.katex]:text-[1.05em]!",
  "[&_.katex-display]:overflow-x-auto! [&_.katex-display]:overflow-y-hidden! [&_.katex-display]:py-2! [&_.katex-display]:px-0! [&_.katex-display]:max-w-full!",
);
