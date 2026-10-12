import type { AIRequest, PaperData } from "./types";

export const HISTORY_LIMITS = { messages: 10, messageChars: 2000, totalChars: 8000 };
const LOCAL_LIMITS = { explain: 6000, translate: 2000, figure: 5000 };
const ABSTRACT_LIMIT = 2000;
const VISUAL_REFERENCES_LIMIT = 4000;

// PDF selections and extracted text can differ in whitespace and wrapped words.
// Keep source offsets so a match still returns the original scientific text.
function searchable(text: string) {
  let value = "";
  const offsets: number[] = [];
  for (const match of text.matchAll(/-\s*\n\s*|\s+|[^\s]/gu)) {
    if (match[0].length === 1 && match[0].charCodeAt(0) < 32 && !/\s/u.test(match[0])) continue;
    if (/^-\s*\n/u.test(match[0])) continue;
    const part = /^\s/u.test(match[0]) ? " " : match[0].toLowerCase();
    if (part === " " && value.endsWith(" ")) continue;
    value += part;
    for (let i = 0; i < part.length; i++) offsets.push(match.index);
  }
  offsets.push(text.length);
  return { value, offsets };
}

function selectionOffset(text: string, selection: string): number {
  const needle = searchable(selection).value.trim();
  if (!needle) return 0;
  const source = searchable(text);
  let index = source.value.indexOf(needle);
  // A cross-page selection or an extraction discrepancy may only match in part.
  if (index < 0 && needle.length > 80)
    index = source.value.indexOf(needle.slice(0, 80));
  return index < 0 ? 0 : source.offsets[index];
}

function excerpt(text: string, offset: number, limit: number): string {
  if (text.length <= limit) return text;
  let start = Math.max(0, Math.min(text.length - limit, offset - Math.floor(limit / 3)));
  const end = start + limit;
  // Prefer complete lines/paragraphs without ever increasing the budget.
  const nextLine = text.indexOf("\n", start);
  if (start > 0 && nextLine >= start && nextLine < Math.min(offset, start + 250))
    start = nextLine + 1;
  const lastLine = text.lastIndexOf("\n", end);
  return text.slice(start, end < text.length && lastLine > Math.max(offset, end - 250) ? lastLine : end).trim();
}

function abstract(data: PaperData, currentPage: number): string {
  for (const page of data.pages.slice(0, 2)) {
    const match = /(?:^|\n)\s*(?:abstract|초록)(?=\s|[:.—-]|$)[^\S\n]*[:.—-]?/iu.exec(page.text);
    if (!match) continue;
    // The current-page excerpt is supplied separately; do not repeat its text.
    if (page.number === currentPage) return "";
    const body = page.text.slice(match.index + match[0].length);
    const heading = /\n\s*(?:1[.\s]+)?(?:introduction|서론)(?=\s|$)/iu.exec(body);
    const text = body.slice(0, Math.min(heading?.index ?? body.length, ABSTRACT_LIMIT)).trim();
    return text ? `[p. ${page.number}] Abstract\n${text}` : "";
  }
  return "";
}

function visualReferences(data: PaperData, currentPage: number, selection: string): string {
  const label = /\b(Figure|Fig\.?|Table)\s*(\d+[a-z]?)(?!\w)/iu.exec(selection);
  if (!label) return "";
  const name = /^tab/iu.test(label[1]) ? "Table" : "(?:Figure|Fig\\.?)";
  const pattern = new RegExp(`\\b${name}\\s*${label[2]}(?!\\w)`, "iu");
  const references: string[] = [];
  let remaining = VISUAL_REFERENCES_LIMIT;
  for (const page of data.pages) {
    if (page.number === currentPage) continue;
    const match = pattern.exec(page.text);
    if (!match) continue;
    const prefix = `[p. ${page.number}]\n`;
    const text = excerpt(page.text, match.index, Math.min(1400, remaining - prefix.length - 2));
    if (!text) continue;
    references.push(prefix + text);
    remaining -= prefix.length + text.length + 2;
    if (remaining < 300) break;
  }
  return references.join("\n\n");
}

export function buildLocalAIContext(
  data: PaperData,
  page: number,
  selection: string,
  kind: keyof typeof LOCAL_LIMITS,
  visualLabel = "",
): Pick<AIRequest, "pageText" | "context"> {
  const text = data.pages.find((item) => item.number === page)?.text || "";
  return {
    pageText: excerpt(text, selectionOffset(text, selection), LOCAL_LIMITS[kind]),
    context: kind === "figure"
      ? visualReferences(data, page, `${visualLabel} ${selection}`)
      : kind === "explain" ? abstract(data, page) : "",
  };
}

export function boundHistory(
  history: NonNullable<AIRequest["history"]>,
  tokenLimits: { total: number; message: number } = { total: Infinity, message: Infinity },
): NonNullable<AIRequest["history"]> {
  const result: NonNullable<AIRequest["history"]> = [];
  let remaining = HISTORY_LIMITS.totalChars;
  let remainingTokens = tokenLimits.total;
  const marker = "\n[…중간 생략…]\n";
  const shorten = (text: string, limit: number) => {
    if (text.length <= limit) return text;
    const head = Math.floor((limit - marker.length) * 0.75);
    return text.slice(0, head) + marker + text.slice(-(limit - marker.length - head));
  };
  for (const message of history.slice(-HISTORY_LIMITS.messages).reverse()) {
    if (remaining === 0 || remainingTokens <= estimateTextTokens(marker)) break;
    const limit = Math.min(HISTORY_LIMITS.messageChars, remaining);
    if (limit <= marker.length && message.text.length > limit) break;
    let text = shorten(message.text, limit);
    const tokens = Math.min(tokenLimits.message, remainingTokens);
    if (estimateTextTokens(text) > tokens) {
      let low = marker.length + 1, high = text.length;
      while (low < high) {
        const middle = Math.ceil((low + high) / 2);
        if (estimateTextTokens(shorten(message.text, middle)) <= tokens) low = middle;
        else high = middle - 1;
      }
      text = shorten(message.text, low);
      if (estimateTextTokens(text) > tokens) break;
    }
    result.unshift({ role: message.role, text });
    remaining -= text.length;
    remainingTokens -= estimateTextTokens(text);
  }
  return result;
}

// A size heuristic, not a model tokenizer. Image tokens are intentionally excluded.
export function estimateTextTokens(text: string): number {
  let latin = 0;
  let other = 0;
  for (const char of text) {
    if (char.codePointAt(0)! <= 0xff) latin++;
    else other++;
  }
  return Math.ceil(latin / 4 + other);
}
