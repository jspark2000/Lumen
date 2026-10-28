import { test } from "node:test";
import assert from "node:assert/strict";
import { buildInitialRetrievalContext, createPaperRetrieval, localRetrievalSource, RETRIEVAL_LIMITS } from "../src/lib/paper-retrieval";
import { estimateTextTokens } from "../src/lib/ai-context";
import type { PaperData } from "../src/lib/types";

const data: PaperData = { title: "Test", outline: [{ title: "1 Method", page: 1, level: 0 }], pages: [
  { number: 1, text: "1 Method\nInitial supplied context.", width: 1, height: 1, figures: [] },
  { number: 2, text: "2 Decoding\nBeam search uses width 4 and length penalty 0.6.", width: 1, height: 1, figures: [] },
  { number: 3, text: "3 Training\nLearning rate warmup uses 4000 steps.", width: 1, height: 1, figures: [] },
] };

test("retrieval can search and read only this document, with no repeated full chunks", () => {
  const retrieval = createPaperRetrieval(localRetrievalSource(data)!, data.pages[0].text);
  const first = retrieval.call({ actions: [{ kind: "search", query: "beam search" }] });
  assert.ok(first.excerpts?.some((chunk) => chunk.page === 2 && chunk.text.includes("0.6")));
  const second = retrieval.call({ actions: [{ kind: "read", ids: [first.excerpts![0].id], neighbors: true }, { kind: "search", query: "warmup" }] });
  assert.ok(second.excerpts?.some((chunk) => chunk.page === 3));
  assert.ok(!second.excerpts?.some((chunk) => chunk.page === 2));
  assert.equal(second.roundsRemaining, 3);
  assert.deepEqual(retrieval.call({ actions: [{ kind: "search", query: "beam" }] }).excerpts, []);
  assert.ok(retrieval.call({ actions: [{ kind: "search", query: "beam" }] }).error);
  assert.equal(retrieval.stats().rounds, 3);
  assert.equal(retrieval.stats().operations, 4);
});

test("five retrieval rounds allow ten actions and refuse a sixth round", () => {
  const source = { outline: [], pages: Array.from({ length: 12 }, (_, i) => ({
    number: i + 1, text: `Evidence from experiment ${i}.`,
  })) };
  const retrieval = createPaperRetrieval(source, "");
  for (let round = 0; round < 5; round++) {
    const result = retrieval.call({ actions: [
      { kind: "read", ids: [round * 2], neighbors: false },
      { kind: "read", ids: [round * 2 + 1], neighbors: false },
    ] });
    assert.equal(result.excerpts?.length, 2);
    assert.equal(result.roundsRemaining, 4 - round);
  }
  assert.equal(retrieval.stats().operations, 10);
  assert.ok(retrieval.call({ actions: [{ kind: "read", ids: [10], neighbors: false }] }).error);
  assert.equal(retrieval.stats().rounds, 5);
});

test("invalid tools/IDs and no-match queries cannot turn into file access or endless search", () => {
  const retrieval = createPaperRetrieval(localRetrievalSource(data)!, "");
  assert.ok(retrieval.call({ actions: [{ kind: "shell", query: "cat ~/.ssh/id_rsa" }] }).error);
  const result = retrieval.call({ actions: [{ kind: "read", ids: [999999], neighbors: true }] });
  assert.deepEqual(result.excerpts, []);
  assert.equal(result.roundsRemaining, 0);
  assert.ok(retrieval.call({ actions: [{ kind: "search", query: "beam" }] }).error);
});

test("initial and accumulated evidence obey budgets for Korean source and reject oversized snapshots", () => {
  assert.equal(buildInitialRetrievalContext({ ...data, pages: [] }, 1, "summary"), "");
  const large: PaperData = { ...data, pages: Array.from({ length: 20 }, (_, i) => ({ ...data.pages[0], number: i + 1,
    text: `${i + 1} Method\n실험 조건 ${i}. ` + "실험 정확도를 측정합니다. ".repeat(100) })) };
  const initial = buildInitialRetrievalContext(large, 1, "실험 정확도");
  assert.ok(estimateTextTokens(initial) <= RETRIEVAL_LIMITS.initialTokens);
  const retrieval = createPaperRetrieval(localRetrievalSource(large)!, initial);
  for (let round = 0; round < RETRIEVAL_LIMITS.rounds; round++) retrieval.call({ actions: [{ kind: "search", query: "실험 정확도" }, { kind: "search", query: "조건" }] });
  assert.ok(retrieval.stats().evidenceTokens <= RETRIEVAL_LIMITS.evidenceTokens);
  assert.ok(retrieval.stats().operations <= RETRIEVAL_LIMITS.operations);
  assert.equal(localRetrievalSource({ ...data, pages: [{ ...data.pages[0], text: "a".repeat(RETRIEVAL_LIMITS.sourceChars + 1) }] }), undefined);
});
