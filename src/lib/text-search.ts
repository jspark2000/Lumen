export function textMatches(text: string, query: string) {
  const value = query.trim();
  if (value.length < 2) return [];
  // Treat user input literally; a phrase can cross a PDF line break.
  const pattern = value.split(/\s+/).map(word => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("\\s+");
  return Array.from(text.matchAll(new RegExp(pattern, "giu")), match => ({
    start: match.index,
    end: match.index + match[0].length,
  }));
}
