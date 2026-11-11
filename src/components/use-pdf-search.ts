import { useEffect, type RefObject } from "react";
import { textMatches } from "@/lib/text-search";

const highlightName = "lumen-pdf-search";

function pageRanges(layer: Element, query: string): Range[] {
  const nodes: { node: Text; start: number; end: number }[] = [];
  const walker = document.createTreeWalker(layer, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  let text = "";
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.nodeType === Node.TEXT_NODE && node.textContent) {
      const start = text.length;
      text += node.textContent;
      nodes.push({ node: node as Text, start, end: text.length });
    } else if (node.nodeName === "BR") text += "\n";
  }
  return textMatches(text, query).flatMap(match => {
    const start = nodes.find(item => item.end > match.start);
    const end = nodes.find(item => item.end >= match.end);
    if (!start || !end) return [];
    const range = document.createRange();
    range.setStart(start.node, match.start - start.start);
    range.setEnd(end.node, match.end - end.start);
    return [range];
  });
}

// Highlight text ranges without rewriting PDF.js spans or repainting canvases.
// Observe only text-layer changes so virtualized pages and zoom stay in sync.
export function usePdfSearch(root: RefObject<HTMLElement | null>, query: string) {
  useEffect(() => {
    const element = root.current;
    if (!element || !CSS.highlights || typeof Highlight === "undefined") return;
    const highlight = new Highlight();
    CSS.highlights.set(highlightName, highlight);
    let frame = 0;
    const update = () => {
      frame = 0;
      highlight.clear();
      for (const layer of element.querySelectorAll(".pdf-card .textLayer")) {
        for (const range of pageRanges(layer, query)) highlight.add(range);
      }
    };
    const containsTextLayer = (node: Node) => node instanceof Element &&
      (node.matches(".textLayer") || !!node.querySelector(".textLayer"));
    const observer = new MutationObserver(records => {
      const changed = records.some(record =>
        (record.target instanceof Element ? record.target : record.target.parentElement)?.closest(".textLayer") ||
        [...record.addedNodes, ...record.removedNodes].some(containsTextLayer));
      if (changed && !frame) frame = requestAnimationFrame(update);
    });
    if (query.trim().length >= 2) {
      update();
      observer.observe(element, { childList: true, subtree: true, characterData: true });
    }
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
      if (CSS.highlights.get(highlightName) === highlight) CSS.highlights.delete(highlightName);
    };
  }, [root, query]);
}
