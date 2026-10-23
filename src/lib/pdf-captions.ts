// Publishers use both punctuation and typography to separate a label from its
// caption (including letter-spaced small caps and appendix/extended-data IDs).
export function matchVisualCaption(text: string, continuation?: string) {
  const match =
    /^(?:(Supplementary|Extended\s+Data)\s+)?(F\s*I\s*G\s*U\s*R\s*E|F\s*I\s*G\.?|T\s*A\s*B\s*L\s*E)\s*([A-Z]?\d+[a-z]?|[IVX]+)\s*([:.|｜]?)(.*)$/i.exec(
      text,
    );
  if (!match) return null;
  // A caller may supply the next line only after checking its position. Keep
  // bare labels invalid for text-only callers (they may be prose references).
  const tail = match[5].trim() || continuation?.trim();
  // A line starting with a cross-reference is not a caption.
  if (
    !tail ||
    /^[,;)\]–-]/.test(tail) ||
    (!match[4] &&
      /^(?:and|or|in|of|shows?|showed|presents?|illustrates?|summari[sz]es?|compares?|provides?|describes?|reports?|demonstrates?|lists?|contains?|defines?|also|we|the results|for the|as|is|are|was|were|has|have|can|will|would|should)\b/i.test(
        tail,
      ))
  )
    return null;
  const prefix = match[1]
    ? /^extended/i.test(match[1])
      ? "Extended Data "
      : "Supplementary "
    : "";
  const kind = /^t/i.test(match[2]) ? ("table" as const) : ("figure" as const);
  return {
    kind,
    number: match[3],
    label: `${prefix}${kind === "table" ? "Table" : "Figure"} ${match[3]}`,
  };
}
