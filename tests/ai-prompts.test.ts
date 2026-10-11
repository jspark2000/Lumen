import { test } from "node:test";
import assert from "node:assert/strict";
import { MAX_PROMPT_CHARS, PROMPTS, readPromptOverrides, requestPrompt } from "../src/lib/ai-prompts";

test("prompt storage recovers valid overrides, ignores corrupt/unknown entries, and follows new defaults for unchanged profiles", () => {
  for (const value of [null, "bad", [], { version: 2, overrides: { chat: "old" } }]) assert.deepEqual(readPromptOverrides(value), {});
  const result = readPromptOverrides({ version: 1, overrides: {
    common: "한국어로 짧게", chat: PROMPTS.chat.text, table: "   ", figure: 123,
    summary: "a".repeat(MAX_PROMPT_CHARS + 1), unknown: "ignore", explain: "내 설명 방식",
  } });
  assert.deepEqual(result, { common: "한국어로 짧게", explain: "내 설명 방식" });
  assert.deepEqual(requestPrompt("chat", result), { profile: "chat", common: "한국어로 짧게" });
  assert.deepEqual(requestPrompt("explain", result), { profile: "explain", common: "한국어로 짧게", task: "내 설명 방식" });
});
