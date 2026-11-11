import { test } from "node:test";
import assert from "node:assert/strict";
import { buildFullSummaryContext, FULL_SUMMARY_MAX_CHARS } from "../src/lib/full-summary";
import type { PaperData } from "../src/lib/types";

const paper = (texts: string[]): PaperData => ({
  title: "Summary", outline: [],
  pages: texts.map((text, i) => ({ number: i + 1, text, width: 600, height: 800, figures: [] })),
});

test("full summary preserves every page verbatim beyond ordinary context limits", () => {
  const texts = ["START " + "본문 ".repeat(60000), "", "References\nREFERENCE_END", "Appendix\nFINAL_EVIDENCE"];
  assert.equal(buildFullSummaryContext(paper(texts)), texts.map((text, i) => `[p. ${i + 1}]\n${text}`).join("\n\n"));
});

test("full summary fails explicitly instead of silently truncating oversized or empty source", () => {
  assert.throws(() => buildFullSummaryContext(paper(["x".repeat(FULL_SUMMARY_MAX_CHARS)])), /200만 자/);
  assert.throws(() => buildFullSummaryContext(paper(["", " \n"])), /본문을 추출하지/);
  assert.throws(() => buildFullSummaryContext({ ...paper(["Available page"]), complete: false }), /모든 페이지/);
});
