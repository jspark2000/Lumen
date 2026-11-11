import { POST as codexPost } from "../src/app/api/codex/route";
import { POST as claudePost } from "../src/app/api/claude/route";
import { aiState } from "../src/lib/ai-server";
import { test } from "node:test";
import assert from "node:assert/strict";
import { PaperCache } from "../src/lib/paper-cache";
import { prepareAIRequest } from "../src/lib/ai-server";
import { inputBudget, providerBudget } from "../src/lib/ai-budget";
import { askCodex } from "../src/lib/ai-client";
import type { AIRequest } from "../src/lib/types";

const source = { pages: [{ number: 1, text: "Beam width is 4. Warmup lasts 4000 steps." }], outline: [] };
const payload: AIRequest = { mode: "chat", title: "Test", page: 1, pageText: "", context: "Initial context", retrievalSource: source };
const request = (input: object) => new Request("http://127.0.0.1/api/codex", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(input) });

test("document cache keys include contents and outline; LRU and expiry bound retained data", () => {
  const cache = new PaperCache(1300, 100);
  const first = cache.put(source);
  assert.equal(cache.put(structuredClone(source)).source, first.source);
  const updated = cache.put({ ...source, outline: [{ title: "Methods", page: 1, level: 0 }] });
  assert.notEqual(first.id, updated.id);
  const changed = cache.put({ ...source, pages: [{ number: 1, text: "Different results." }] });
  assert.notEqual(first.id, changed.id);
  assert.equal(cache.get(first.id!), undefined);
  const now = Date.now;
  try { Date.now = () => now() + 101; assert.equal(cache.get(changed.id!), undefined); }
  finally { Date.now = now; }
});

test("registered documents reuse the index source while retrieval state remains per request", async () => {
  const first = await prepareAIRequest(request(payload));
  assert.ok(!(first instanceof Response));
  assert.ok(first.documentId);
  const second = await prepareAIRequest(request({ ...payload, retrievalSource: undefined, retrievalDocumentId: first.documentId }));
  assert.ok(!(second instanceof Response));
  assert.equal(second.cacheHit, true);
  assert.equal(second.input.retrievalSource, first.input.retrievalSource);
  const action = { actions: [{ kind: "search", query: "beam" }] };
  assert.equal(first.retrieval!.call(action).excerpts?.length, 1);
  assert.equal(first.retrieval!.call(action).excerpts?.length, 0);
  assert.equal(second.retrieval!.call(action).excerpts?.length, 1);
  const missing = await prepareAIRequest(request({ ...payload, retrievalSource: undefined, retrievalDocumentId: "0".repeat(64) }));
  assert.ok(missing instanceof Response);
  assert.equal(missing.status, 409);
  const invalid = await prepareAIRequest(request({ ...payload, mode: "summary", retrievalSource: undefined, retrievalDocumentId: first.documentId }));
  assert.ok(invalid instanceof Response);
  assert.equal(invalid.status, 400);
});

test("input budget includes instructions, tool schema, image allowance and output headroom", () => {
  assert.equal(inputBudget("가".repeat(10000), "", "", false, 12000, 1000).fits, false);
  assert.equal(inputBudget("hello", "", "", false, 12000, 1000).fits, true);
  assert.equal(inputBudget("hello", "instructions ".repeat(1000), "tools ".repeat(1000), true, 12000, 1000).fits, false);
  const previous = process.env.LUMEN_MODEL_CONTEXT_LIMITS;
  try {
    process.env.LUMEN_MODEL_CONTEXT_LIMITS = JSON.stringify({ "codex:custom": 32768, "claude:custom": 65536 });
    assert.equal(providerBudget("codex", "custom"), 32768);
    assert.equal(providerBudget("claude", "custom"), 65536);
  } finally { if (previous === undefined) delete process.env.LUMEN_MODEL_CONTEXT_LIMITS; else process.env.LUMEN_MODEL_CONTEXT_LIMITS = previous; }
});

test("client reuses document IDs, retries cache misses once before generation, and reports timing", async () => {
  const original = globalThis.fetch;
  const bodies: AIRequest[] = [];
  const encoder = new TextEncoder();
  let expire = false;
  globalThis.fetch = async (_, init) => {
    const body = JSON.parse(String(init?.body)); bodies.push(body);
    if (body.retrievalDocumentId && expire) { expire = false; return Response.json({ code: "DOCUMENT_CACHE_MISS" }, { status: 409 }); }
    return new Response(new ReadableStream({ start(controller) {
      for (const event of [{ type: "document", id: "a".repeat(64) }, { type: "delta", text: "answer" }, { type: "metrics", stages: { parsedMs: 1 }, success: true }, { type: "done" }])
        controller.enqueue(encoder.encode(JSON.stringify(event) + "\n"));
      controller.close();
    } }));
  };
  try {
    let reported = false;
    await askCodex(payload, new AbortController().signal, () => {}, undefined, undefined, metrics => {
      assert.ok(metrics.requestId); assert.equal(metrics.stages?.parsedMs, 1); assert.ok(metrics.stages!.clientFirstAnswerMs >= 0); reported = true;
    });
    assert.ok(reported);
    await askCodex(payload, new AbortController().signal, () => {});
    assert.ok(bodies[0].retrievalSource);
    assert.equal(bodies[1].retrievalSource, undefined);
    expire = true;
    await askCodex(payload, new AbortController().signal, () => {});
    assert.equal(bodies.length, 4);
    assert.ok(bodies[3].retrievalSource);
  } finally { globalThis.fetch = original; }
});


test("both providers reject over-budget full summaries before reserving or spawning a process", async () => {
  const previous = process.env.LUMEN_CONTEXT_TOKENS;
  const active = aiState.lumenCodexRequests;
  try {
    process.env.LUMEN_CONTEXT_TOKENS = "8192";
    for (const post of [codexPost, claudePost]) {
      const response = await post(request({ ...payload, retrievalSource: undefined, mode: "summary", context: "Scientific evidence. ".repeat(6000) }));
      assert.equal(response.status, 413);
      assert.equal((await response.json()).code, "INPUT_BUDGET_EXCEEDED");
      assert.equal(aiState.lumenCodexRequests, active);
    }
  } finally { if (previous === undefined) delete process.env.LUMEN_CONTEXT_TOKENS; else process.env.LUMEN_CONTEXT_TOKENS = previous; }
});
