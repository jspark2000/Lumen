import { stripSourceMarkers } from "./translation-alignment";
import type { Figure, TranslationVisual } from "./types";

export const TRANSLATION_WIDTH_KEY = "lumen-translation-width";
export const MIN_TRANSLATION_WIDTH = 0.65;
export const MAX_TRANSLATION_WIDTH = 2.5;
export const VISUAL_URL_PREFIX = "/__lumen_visual__/";

export function clampTranslationWidth(value: number) {
  return Number.isFinite(value)
    ? Math.min(MAX_TRANSLATION_WIDTH, Math.max(MIN_TRANSLATION_WIDTH, value))
    : 1;
}

export function readTranslationWidth(value: string | null) {
  try {
    const saved: unknown = JSON.parse(value || "null");
    return typeof saved === "number" ? clampTranslationWidth(saved) : 1;
  } catch {
    return 1;
  }
}

export const visualMarker = (id: string) => `[[LUMEN_VISUAL:${id}]]`;
export function translationVisuals(figures: Figure[]): TranslationVisual[] {
  return figures
    .filter((figure) => !!figure.rect)
    .slice(0, 24)
    .map(({ id, label, caption, rect, captionRect, kind }) => ({
      id,
      label,
      caption: caption.slice(0, 8000),
      captionPosition:
        captionRect && rect
          ? captionRect.y < rect.y
            ? ("before" as const)
            : ("after" as const)
          : kind === "table"
            ? ("before" as const)
            : ("after" as const),
    }));
}

function captionStart(text: string, visual: TranslationVisual) {
  const number = visual.label.split(" ").at(-1)!;
  const escaped = number.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const kind = /table/i.test(visual.label)
    ? "(?:Table|표)"
    : "(?:Figure|Fig\\.?|그림)";
  const match = new RegExp(
    `^[ \\t]*(?:\\*\\*)?${kind}\\s*${escaped}(?=[:.\\s*]|$)`,
    "im",
  ).exec(text);
  return match?.index ?? -1;
}

// The model places markers at captions. The app, not the model, supplies pixels.
export function markTranslationSource(
  text: string,
  visuals: TranslationVisual[],
) {
  let source = text.slice(0, 48000);
  for (const visual of visuals) {
    const start = captionStart(source, visual);
    if (start >= 0 && visual.captionPosition === "before") {
      const captionPattern = visual.caption
        .trim()
        .split(/\s+/)
        .map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
        .join("\\s+");
      const match = new RegExp(captionPattern).exec(source.slice(start));
      const end = match
        ? start + match.index + match[0].length
        : source.indexOf("\n", start);
      const position = end >= 0 ? end : source.length;
      source = `${source.slice(0, position)}\n${visualMarker(visual.id)}\n${source.slice(position)}`;
    } else if (start >= 0)
      source = `${source.slice(0, start)}${visualMarker(visual.id)}\n${source.slice(start)}`;
  }
  return source;
}

export function prepareVisualMarkdown(
  text: string,
  visuals: TranslationVisual[],
  complete: boolean,
) {
  const byId = new Map(visuals.map((visual) => [visual.id, visual]));
  const seen = new Set<string>();
  const image = (visual: TranslationVisual) =>
    `![${visual.label}](${VISUAL_URL_PREFIX}${visual.id})`;
  const normalized = text.replace(
    /!\[[^\]\n]*\]\(\/__lumen_visual__\/([a-zA-Z0-9-]+)\)/g,
    (_, id: string) => visualMarker(id),
  );
  let result = normalized.replace(
    /\[\[LUMEN_VISUAL:([^\]\r\n]+)\]\]/g,
    (_, id: string) => {
      const visual = byId.get(id);
      if (!visual || seen.has(id)) return "";
      seen.add(id);
      return `\n\n${image(visual)}\n\n`;
    },
  );
  // Never show an incomplete control token during streaming.
  result = result.replace(/\[\[LUMEN_VISUAL(?::[^\]\r\n]*)?(?:\])?$/g, "");
  if (visuals.some((visual) => /^Table\s/i.test(visual.label))) {
    const lines = result.split("\n"),
      kept: string[] = [];
    const separator = /^\s*\|?\s*:?-{3,}:?\s*(?:\|\s*:?-{3,}:?\s*)+\|?\s*$/;
    for (let i = 0; i < lines.length; i++) {
      if (lines[i].includes("|") && separator.test(lines[i + 1] || "")) {
        i += 2;
        while (i < lines.length && lines[i].includes("|") && lines[i].trim())
          i++;
        i--;
      } else kept.push(lines[i]);
    }
    result = kept.join("\n");
  }
  if (complete) {
    for (const visual of visuals) {
      if (seen.has(visual.id)) continue;
      const start = captionStart(result, visual);
      const block = `${image(visual)}\n\n`;
      if (start >= 0 && visual.captionPosition === "before") {
        const end = result.indexOf("\n\n", start);
        const position = end >= 0 ? end : result.length;
        result =
          result.slice(0, position) + "\n\n" + block + result.slice(position);
      } else
        result =
          start >= 0
            ? result.slice(0, start) + block + result.slice(start)
            : `${result}\n\n${block}`;
    }
  }
  return result;
}

export function copyTranslation(text: string) {
  return stripSourceMarkers(text).replace(/\[\[LUMEN_VISUAL:[^\]\r\n]+\]\]/g, "").trim();
}
