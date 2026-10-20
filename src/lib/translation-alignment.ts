// IDs refer to lines in the exact current-page source, independent of wrapping
// in the translated view. Visual placeholder lines count toward these IDs too.
export function numberedTranslationSource(text: string) {
  return text.split("\n").map((line, index) => `[L${index + 1}] ${line}`).join("\n");
}

export function stripSourceMarkers(text: string) {
  return text
    .replace(/<!--\s*LUMEN_SOURCE:[\s\S]*?-->/g, "")
    .replace(/<!--\s*LUMEN_SOURCE:[\s\S]*$/, "");
}

type MarkdownNode = {
  type: string;
  value?: string;
  children?: MarkdownNode[];
  data?: { hProperties?: Record<string, unknown> };
};

// Consume comments without enabling raw HTML. Only the next block receives the
// range: a missing marker must never inherit another paragraph's source.
export function remarkTranslationAlignment({ lineCount }: { lineCount: number }) {
  return (tree: MarkdownNode) => {
    let range: { start: number; end: number } | undefined;
    tree.children = tree.children?.filter((node) => {
      if (node.type === "html" && /<!--\s*LUMEN_SOURCE:/.test(node.value || "")) {
        const match = /^<!--\s*LUMEN_SOURCE:(\d+)-(\d+)\s*-->$/.exec(node.value?.trim() || "");
        const start = Number(match?.[1]), end = Number(match?.[2]);
        range = Number.isSafeInteger(start) && Number.isSafeInteger(end) &&
          start >= 1 && start <= end && end <= lineCount ? { start, end } : undefined;
        return false;
      }
      if (range) {
        node.data = { ...node.data, hProperties: {
          ...node.data?.hProperties,
          "data-source-start": range.start,
          "data-source-end": range.end,
        } };
      }
      range = undefined;
      return true;
    });
  };
}

export function alignedSourceText(source: string, ranges: { start: number; end: number }[]) {
  const lines = source.split("\n");
  if (!ranges.length || ranges.some(({ start, end }) =>
    !Number.isSafeInteger(start) || !Number.isSafeInteger(end) ||
    start < 1 || end < start || end > lines.length)) return undefined;
  const selected = new Set<number>();
  for (const { start, end } of ranges)
    for (let i = start - 1; i < end; i++) selected.add(i);
  return [...selected].sort((a, b) => a - b).map(i => lines[i])
    .filter(line => !/^\s*\[\[LUMEN_VISUAL:/.test(line)).join("\n").trim() || undefined;
}
