// Run with node --import tsx. Synthetic source, no LLM calls.
import retrieval from "../src/lib/paper-retrieval.ts";
const { localRetrievalSource, buildInitialRetrievalContext, createPaperRetrieval } = retrieval;
const time = fn => { const started = performance.now(); const value = fn(); return { ms: performance.now() - started, value }; };
const median = values => Number(values.sort((a, b) => a - b)[Math.floor(values.length / 2)].toFixed(2));
for (const count of [15, 100, 300]) {
  const data = { title: "Synthetic", outline: [], pages: Array.from({ length: count }, (_, i) => ({
    number: i + 1, width: 612, height: 792, figures: [],
    text: Array.from({ length: 20 }, (_, j) => `Section ${i} experiment ${j}: the model evaluates attention weights and learning rate schedules. Training uses several configurations with different batch sizes. The evaluation measures accuracy and computational complexity under controlled conditions.\n`).join("\n"),
  })) };
  const source = localRetrievalSource(data);
  const initial = buildInitialRetrievalContext(data, 1, "learning rate training");
  const cold = time(() => createPaperRetrieval(source, initial));
  const warm = Array.from({ length: 5 }, () => time(() => createPaperRetrieval(source, initial)).ms);
  const withoutCache = Array.from({ length: 5 }, () => time(() => createPaperRetrieval(structuredClone(source), initial)).ms);
  console.log(JSON.stringify({ pages: count, fullRequestBytes: Buffer.byteLength(JSON.stringify({ retrievalSource: source, context: initial })),
    cachedRequestBytes: Buffer.byteLength(JSON.stringify({ retrievalDocumentId: "a".repeat(64), context: initial })),
    coldMs: Number(cold.ms.toFixed(2)), warmMedianMs: median(warm), uncachedMedianMs: median(withoutCache) }));
}
