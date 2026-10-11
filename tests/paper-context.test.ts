import { test } from "node:test";
import assert from "node:assert/strict";
import { buildContext, CHAT_CONTEXT_LIMITS } from "../src/lib/paper-context";
import { boundHistory, estimateTextTokens } from "../src/lib/ai-context";
import type { PaperData } from "../src/lib/types";
import { readFile } from "node:fs/promises";

function paper(texts: string[], outline: PaperData["outline"] = []): PaperData {
  return {
    title: "Retrieval paper", outline,
    pages: texts.map((text, index) => ({ number: index + 1, text, width: 612, height: 792, figures: [] })),
  };
}

test("specific English and Korean questions retrieve late evidence even when the paper is under the old threshold", () => {
  const data = paper([
    "Abstract\nWe introduce a sequence model.\n1 Introduction\nBackground and motivation.",
    "2 Architecture\nThe encoder uses six layers and residual connections.",
    "3 Training\n" + "We describe corpus preparation and batching.\n".repeat(90) +
      "The learning rate is increased linearly for 4000 warmup steps, then decreases with the inverse square root of the step number.",
    "4 Results\nThe model achieves 28.4 BLEU on the translation benchmark.",
    "References\nUnrelated bibliography entry.",
  ]);
  for (const question of ["학습률 스케줄이 어떻게 됨?", "이 논문의 학습률 스케줄을 요약해줘", "What learning rate and warmup schedule does it use?"]) {
    const source = buildContext(data, 1, question);
    assert.ok(source.includes("4000 warmup steps"));
    assert.ok(source.includes("[p. 3]"));
    assert.ok(source.length < data.pages.reduce((sum, page) => sum + page.text.length, 0));
    assert.ok(!source.includes("Unrelated bibliography entry."));
    assert.ok(!source.includes("sampled across sections"));
    assert.ok(estimateTextTokens(source) <= CHAT_CONTEXT_LIMITS.tokens);
  }
  const different = buildContext(data, 1, "BLEU 성능이 얼마야?");
  assert.ok(different.includes("28.4 BLEU"));
  assert.notEqual(different, buildContext(data, 1, "학습률 스케줄이 어떻게 됨?"));
});

test("selected anchor paragraphs retain adjacent definitions and page citations", () => {
  const data = paper([
    "1 Method\n" + "Unrelated setup.\n".repeat(100) +
      "DEFINITION_BEFORE: tau is the temperature used to calibrate probabilities.\n\n" +
      "Calibration uses tau to adjust confidence estimates.\n".repeat(22) +
      "\nDEFINITION_AFTER: larger tau yields a flatter probability distribution.\n" + "Unrelated ending.\n".repeat(100),
  ]);
  const source = buildContext(data, 1, "How is calibration performed?");
  assert.ok(source.includes("DEFINITION_BEFORE"));
  assert.ok(source.includes("DEFINITION_AFTER"));
  assert.ok(source.includes("[p. 1]"));
  assert.ok(estimateTextTokens(source) <= CHAT_CONTEXT_LIMITS.tokens);
});

test("summary questions cover abstract, method, experiment and conclusion instead of only the current page", () => {
  const data = paper([
    "Author list.\nAbstract\nABSTRACT_EVIDENCE. " + "Model overview. ".repeat(120) +
      "\n1 Introduction\nINTRO_EVIDENCE. " + "Background. ".repeat(200),
    "2 Method\nMETHOD_EVIDENCE. " + "Detailed method. ".repeat(800),
    "3 Experiments\nEXPERIMENT_EVIDENCE. " + "Experiment protocol. ".repeat(800),
    "4 Conclusion\nCONCLUSION_EVIDENCE. " + "Conclusions. ".repeat(800),
    "References\nBIBLIOGRAPHY_ONLY. " + "References. ".repeat(800),
  ], [
    { title: "1 Introduction", page: 1, level: 0 },
    { title: "2 Method", page: 2, level: 0 },
    { title: "3 Experiments", page: 3, level: 0 },
    { title: "4 Conclusion", page: 4, level: 0 },
  ]);
  for (const question of ["논문 전체를 요약해줘", "핵심 기여가 뭐야?", "Summarize this paper"]) {
    const source = buildContext(data, 2, question);
    for (const label of ["ABSTRACT_EVIDENCE", "METHOD_EVIDENCE", "EXPERIMENT_EVIDENCE", "CONCLUSION_EVIDENCE"])
      assert.ok(source.includes(label), `${question}: missing ${label}`);
    assert.ok(!source.includes("BIBLIOGRAPHY_ONLY"));
    assert.ok(source.length <= CHAT_CONTEXT_LIMITS.chars);
    assert.ok(estimateTextTokens(source) <= CHAT_CONTEXT_LIMITS.tokens);
  }
});

test("short follow-ups retrieve the topic in recent user history with less weight than the new question", () => {
  const data = paper([
    "1 Introduction\nWe discuss classification and sequence generation.",
    "2 Training\nThe learning rate warmup reduces instability during optimizer training.\n".repeat(50),
    "3 Position\nSinusoidal positional encoding represents token positions.\n".repeat(50),
  ]);
  const history = [{ role: "user" as const, text: "학습률 warmup은 어떻게 설정해?" }];
  const followup = buildContext(data, 1, "그럼 왜 그렇게 해?", history);
  assert.ok(followup.includes("reduces instability"));
  assert.ok(followup.includes("[p. 2]"));
  const changed = buildContext(data, 1, "Sinusoidal positional encoding은 어떻게 구성돼?", history);
  assert.ok(changed.includes("represents token positions"));
  assert.notEqual(changed, followup);
});

test("weak matches broaden section coverage and explicit page questions include the requested page", () => {
  const data = paper([
    "1 Method\nMETHOD_FALLBACK evidence.",
    "2 Results\nRESULT_FALLBACK evidence.",
    "3 Discussion\nDISCUSSION_FALLBACK evidence.",
  ]);
  const source = buildContext(data, 1, "미지의 개념이 뭐야?");
  assert.ok(source.includes("limited keyword matches"));
  for (const label of ["METHOD_FALLBACK", "RESULT_FALLBACK", "DISCUSSION_FALLBACK"])
    assert.ok(source.includes(label));
  for (const question of ["3페이지 내용을 설명해줘", "Explain page 3"]) {
    const requested = buildContext(data, 1, question);
    assert.ok(requested.includes("[p. 3]"));
    assert.ok(requested.includes("DISCUSSION_FALLBACK"));
  }
});

test("Korean and symbol-heavy source respects token and character budgets with no empty headings-only output", () => {
  const data = paper(Array.from({ length: 25 }, (_, i) =>
    `${i + 1} Method\n` + `실험 결과 ${i}의 정확도와 성능을 측정합니다. α β γ ∑.\n`.repeat(600)));
  for (const question of ["논문 전체를 요약해줘", "실험 결과 정확도는?", "unknownxyz"]) {
    const source = buildContext(data, 8, question);
    assert.ok(source.length <= CHAT_CONTEXT_LIMITS.chars);
    assert.ok(estimateTextTokens(source) <= CHAT_CONTEXT_LIMITS.tokens);
    assert.ok(source.includes("측정합니다"));
  }
  assert.equal(buildContext(paper(["", " \n"]), 1, "질문"), "");
});

test("this-page questions include the requested page's ending without global summary sampling", () => {
  const data = paper([
    "1 Introduction\nRemote introduction.",
    "2 Method\n" + "Current page details.\n".repeat(200) + "PAGE_END_EVIDENCE: the final constraint is positivity.",
    "3 Results\nRemote results.",
  ]);
  for (const question of ["이 페이지를 요약해줘", "Explain this page"]) {
    const source = buildContext(data, 2, question);
    assert.ok(source.includes("PAGE_END_EVIDENCE"));
    assert.ok(source.includes("[p. 2]"));
    assert.ok(!source.includes("sampled across sections"));
    assert.ok(!source.includes("Remote results."));
  }
});

test("Korean bibliography and author questions can retrieve references and author metadata", () => {
  const data = paper([
    "Paper title\nAlice Author\nBob Researcher\nAbstract\nWe propose a model.\n1 Introduction\nBackground.",
    "2 Method\nThe model method.",
    "References\nREFERENCE_EVIDENCE: An earlier cited paper.",
  ]);
  assert.ok(buildContext(data, 2, "참고문헌을 알려줘").includes("REFERENCE_EVIDENCE"));
  assert.ok(buildContext(data, 2, "이 논문의 저자는 누구야?").includes("Alice Author"));
});

test("chat history reserves room for source evidence without modifying saved conversation", () => {
  const messages = Array.from({ length: 10 }, (_, i) => ({
    role: i % 2 ? "assistant" as const : "user" as const,
    text: `시작${i} ` + "가나다라 ".repeat(800) + ` 끝${i}`,
  }));
  const original = structuredClone(messages);
  const history = boundHistory(messages, { total: 1800, message: 900 });
  assert.ok(history.reduce((total, message) => total + estimateTextTokens(message.text), 0) <= 1800);
  assert.ok(history.every((message) => estimateTextTokens(message.text) <= 900));
  assert.ok(history.at(-1)!.text.endsWith("끝9"));
  assert.ok(history.some((message) => message.role === "user"));
  assert.deepEqual(messages, original);
  const data = paper(["1 Method\n" + "Source evidence. ".repeat(3000)]);
  const source = buildContext(data, 1, "방법 설명", history);
  assert.ok(estimateTextTokens(source) + estimateTextTokens(JSON.stringify(history)) + estimateTextTokens("방법 설명") + 1000 <= CHAT_CONTEXT_LIMITS.inputTokens);
});

test("cached indexing never reads the full paper again for the next query", () => {
  const data = paper(["1 Method\nThe optimizer is Adam.", "2 Results\nThe accuracy is 95 percent."]);
  let reads = 0;
  for (const page of data.pages) {
    const text = page.text;
    Object.defineProperty(page, "text", { get: () => { reads++; return text; } });
  }
  buildContext(data, 1, "optimizer");
  const indexedReads = reads;
  assert.ok(indexedReads > 0);
  const next = buildContext(data, 1, "accuracy");
  assert.ok(next.includes("95 percent"));
  assert.equal(reads, indexedReads);
});

test("a focused question keeps evidence at the end of a long Korean paragraph", () => {
  const data = paper([
    "1 Introduction\n배경 설명입니다.",
    "2 Method\n" + "일반적인 배경을 자세하게 기술합니다. ".repeat(42) +
      "희소성의 임계값은 정확히 0.037로 설정합니다.",
  ]);
  const source = buildContext(data, 1, "희소성을 어떻게 설정하나요?");
  assert.ok(source.includes("임계값은 정확히 0.037"));
  assert.ok(estimateTextTokens(source) <= CHAT_CONTEXT_LIMITS.tokens);
});

test("document-defined abbreviations retrieve expanded names on distant pages", () => {
  const data = paper([
    "Abstract\nWe introduce Random Feature Calibration (RFC).",
    ...Array.from({ length: 12 }, (_, i) => `${i + 1} Background\n` + "Unrelated background. ".repeat(150)),
    "14 Evaluation\nRandom Feature Calibration achieves a calibration error of 0.012.",
  ]);
  const source = buildContext(data, 2, "RFC의 측정값은?");
  assert.ok(source.includes("error of 0.012"));
  assert.ok(!source.includes("limited keyword matches"));
});

test("a new named topic produces the same retrieval with or without unrelated history", () => {
  const data = paper([
    "1 Introduction\nBackground.",
    "2 Training\n" + "Learning rate warmup schedule optimizer Adam. ".repeat(100),
    "3 Position\nSinusoidal positional encoding uses sine and cosine functions.",
  ]);
  for (const question of [
    "Sinusoidal positional encoding은 어떻게 구성돼?",
    "그럼 Sinusoidal positional encoding은 어떻게 구성돼?",
    "Sinusoidal positional encoding: why is it useful?",
  ]) {
    assert.equal(buildContext(data, 1, question, [
      { role: "user", text: "학습률 warmup은 어떻게 설정해?" },
      { role: "assistant", text: "Learning rate warmup optimizer training." },
    ]), buildContext(data, 1, question));
  }
});

test("comparison retrieval covers a less frequent second topic despite repeated first-topic matches", () => {
  const data = paper([
    "1 Introduction\nComparison of calibration algorithms.",
    ...Array.from({ length: 12 }, (_, i) => `${i + 2} Experiment\n` +
      "Temperature scaling temperature scaling reduces calibration error. ".repeat(30)),
    "14 Alternative\nIsotonic regression requires a separate validation set of 900 examples.",
  ]);
  const source = buildContext(data, 1, "Temperature scaling과 isotonic regression의 차이는?");
  assert.ok(source.includes("Temperature scaling"));
  assert.ok(source.includes("900 examples"));
});

test("numbered bibliography sections are excluded unless references are requested", () => {
  const data = paper([
    "1 Method\nThe learning rate is 0.001.",
    "8 References\nBIB_ONLY: learning rate warmup schedule optimizer bibliography.",
  ]);
  assert.ok(!buildContext(data, 1, "learning rate").includes("BIB_ONLY"));
  assert.ok(buildContext(data, 1, "참고문헌 learning rate").includes("BIB_ONLY"));
});

test("explicit page queries rank the requested evidence before a long page's opening", () => {
  const data = paper([
    "1 Introduction\nBackground.",
    "2 Method\n" + "무관한 배경 지식을 매우 상세하게 설명합니다.\n".repeat(900) +
      "희소성 임계값은 0.037입니다.",
  ]);
  assert.ok(buildContext(data, 1, "2페이지의 희소성 임계값은?").includes("0.037"));
});

test("real sample PDF preserves known evidence and context budgets across Korean and English queries", async () => {
  const { getDocument, OPS } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const { extractPaper } = await import("../src/lib/pdf-data");
  const task = getDocument({
    data: new Uint8Array(await readFile(new URL("../public/attention-is-all-you-need.pdf", import.meta.url))),
    useSystemFonts: true,
  });
  try {
    const data = await extractPaper(await task.promise, "Sample", () => false, OPS);
    assert.ok(data);
    const cases = [
      ["학습률 스케줄과 warmup은 어떻게 설정돼?", "4000", "[p. 7]"],
      ["BLEU 성능은?", "28.4", "[p. 8]"],
      ["Sinusoidal positional encoding은 어떻게 구성돼?", "sin(", "[p. 5]"],
      ["RNN과 self attention의 복잡도를 비교해줘", "recurrent", "[p. 6]"],
    ];
    for (const [question, evidence, page] of cases) {
      const source = buildContext(data, 1, question);
      assert.ok(source.includes(evidence), `${question}: missing ${evidence}`);
      assert.ok(source.includes(page), `${question}: missing ${page}`);
      assert.ok(source.length <= CHAT_CONTEXT_LIMITS.chars);
      assert.ok(estimateTextTokens(source) <= CHAT_CONTEXT_LIMITS.tokens);
    }
  } finally {
    await task.destroy();
  }
});
