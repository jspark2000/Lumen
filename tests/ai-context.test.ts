import { test } from "node:test";
import assert from "node:assert/strict";
import { boundHistory, buildLocalAIContext, estimateTextTokens, HISTORY_LIMITS } from "../src/lib/ai-context";
import type { PaperData } from "../src/lib/types";

function paper(texts: string[]): PaperData {
  return {
    title: "Test paper", outline: [],
    pages: texts.map((text, index) => ({
      number: index + 1, text, width: 612, height: 792, figures: [],
    })),
  };
}

test("local explanations find a late selected passage despite PDF wrapping and retain only abstract context", () => {
  const data = paper([
    "Title\nAbstract\nWe propose an efficient model.\n1 Introduction\nINTRODUCTION_ONLY",
    "Unrelated first section.\n".repeat(600) +
      "Context before the passage.\nThe trans-\nformer processes\n sequences in parallel.\nContext after the passage.\n" +
      "Unrelated later section.\n".repeat(600),
    "UNRELATED_REMOTE_PAGE",
  ]);
  const source = buildLocalAIContext(data, 2, "The transformer processes sequences in parallel.", "explain");
  assert.ok(source.pageText.includes("The trans-\nformer"));
  assert.ok(source.pageText.includes("Context before the passage."));
  assert.ok(source.pageText.includes("Context after the passage."));
  assert.ok(source.pageText.length <= 6000);
  assert.equal(source.context, "[p. 1] Abstract\nWe propose an efficient model.");
  assert.ok(!source.context.includes("INTRODUCTION_ONLY"));
  assert.ok(!source.context.includes("UNRELATED_REMOTE_PAGE"));
});

test("selected translation retains end-of-page context without a full page or abstract", () => {
  const data = paper([
    "Abstract\nThis is background.\n1 Introduction\nMore background.",
    "Distant text.\n".repeat(1000) + "Nearby definition.\nSelected final sentence.",
  ]);
  const source = buildLocalAIContext(data, 2, "Selected final sentence.", "translate");
  assert.ok(source.pageText.endsWith("Selected final sentence."));
  assert.ok(source.pageText.includes("Nearby definition."));
  assert.ok(source.pageText.length <= 2000);
  assert.equal(source.context, "");
});

test("equation context matches cleaned glyphs without losing the surrounding source text", () => {
  const equation = "E(S) =\nhi\n\u0000\nsi\u0001 + E_k(S)";
  const source = buildLocalAIContext(paper([
    "Distant text.\n".repeat(1000) + "Nearby symbol definition.\n" + equation + "\nNearby interpretation.",
  ]), 1, "E(S) =\nhi\n\nsi + E_k(S)", "explain");
  assert.ok(source.pageText.includes(equation));
  assert.ok(source.pageText.includes("Nearby symbol definition."));
  assert.ok(source.pageText.includes("Nearby interpretation."));
});

test("visual questions include exact label references, bounded and attributed to their pages", () => {
  const data = paper([
    "Figure 1: The architecture.\nLocal discussion.",
    "Figure 10 is unrelated. REMOTE_UNRELATED",
    "Distant text.\n".repeat(400) + "As shown in Fig. 1, the encoder has six layers.\n" + "More text.\n".repeat(400),
    "Table 1 contains unrelated scores.",
    "Figure 1 also illustrates residual connections.",
  ]);
  const source = buildLocalAIContext(data, 1, "The architecture.", "figure", "Figure 1");
  assert.ok(source.context.includes("[p. 3]"));
  assert.ok(source.context.includes("encoder has six layers"));
  assert.ok(source.context.includes("[p. 5]"));
  assert.ok(!source.context.includes("[p. 1]"));
  assert.ok(!source.context.includes("[p. 2]"));
  assert.ok(!source.context.includes("[p. 4]"));
  assert.ok(source.context.length <= 4000);
  assert.equal(buildLocalAIContext(data, 1, "", "figure", "선택한 영역").context, "");
});

test("a first-page abstract is not repeated and missing text never imports unrelated pages", () => {
  const data = paper(["Abstract\nThe model.\n1 Introduction\nThe method.", "Remote text."]);
  assert.equal(buildLocalAIContext(data, 1, "The model.", "explain").context, "");
  assert.equal(buildLocalAIContext(paper(["No abstract here."]), 1, "", "explain").context, "");
  assert.deepEqual(buildLocalAIContext(data, 99, "", "translate"), { pageText: "", context: "" });
});

test("history retains recent messages and both ends of long answers without changing saved history", () => {
  const history = Array.from({ length: 12 }, (_, i) => ({
    role: i % 2 ? "assistant" as const : "user" as const,
    text: `message-${i}-start ` + "길게 ".repeat(3000) + ` message-${i}-end`,
  }));
  const original = structuredClone(history);
  const bounded = boundHistory(history);
  assert.ok(bounded.length <= HISTORY_LIMITS.messages);
  assert.ok(bounded.every(({ text }) => text.length <= HISTORY_LIMITS.messageChars));
  assert.ok(bounded.reduce((length, { text }) => length + text.length, 0) <= HISTORY_LIMITS.totalChars);
  assert.ok(bounded.at(-1)!.text.startsWith("message-11-start"));
  assert.ok(bounded.at(-1)!.text.endsWith("message-11-end"));
  assert.ok(bounded.at(-1)!.text.includes("[…중간 생략…]"));
  assert.deepEqual(history, original);
  assert.deepEqual(boundHistory(bounded), bounded);
  assert.deepEqual(boundHistory([{ role: "user", text: "질문" }, { role: "assistant", text: "답변" }]),
    [{ role: "user", text: "질문" }, { role: "assistant", text: "답변" }]);
});

test("history totals are bounded even with many short messages or a partly filled remaining budget", () => {
  const messages = Array.from({ length: 20 }, (_, i) => ({ role: "user" as const, text: `Question ${i}` }));
  assert.deepEqual(boundHistory(messages), messages.slice(-10));
  const mixed = boundHistory([
    { role: "user", text: "old ".repeat(4000) },
    ...Array.from({ length: 5 }, () => ({ role: "assistant" as const, text: "a".repeat(1500) })),
  ]);
  assert.equal(mixed.reduce((length, { text }) => length + text.length, 0), 8000);
  assert.equal(mixed[0].text.length, 500);
});

test("token estimates count Korean separately and never include image data", () => {
  assert.equal(estimateTextTokens("a".repeat(150000)), 37500);
  assert.equal(estimateTextTokens("한글문장"), 4);
  assert.equal(estimateTextTokens("abcd한글"), 3);
});
