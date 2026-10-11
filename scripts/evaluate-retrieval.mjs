// Explicit live evaluation: consumes the signed-in Codex account's model quota.
// Run: node --import tsx scripts/evaluate-retrieval.mjs [output.json]
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { getDocument, OPS } from "pdfjs-dist/legacy/build/pdf.mjs";
import pdf from "../src/lib/pdf-data.ts";
import context from "../src/lib/paper-context.ts";
import retrieval from "../src/lib/paper-retrieval.ts";
import route from "../src/app/api/codex/route.ts";
import ai from "../src/lib/ai-context.ts";

const output = resolve(process.argv[2] || "test-results/retrieval-evaluation.json");
await mkdir(dirname(output), { recursive: true });
const task = getDocument({ data: new Uint8Array(await readFile(new URL("../public/attention-is-all-you-need.pdf", import.meta.url))), useSystemFonts: true });
let data;
try { data = await pdf.extractPaper(await task.promise, "Attention Is All You Need", () => false, OPS); }
finally { await task.destroy(); }
if (!data) throw new Error("Could not extract sample PDF");
const source = retrieval.localRetrievalSource(data);
const chunks = context.paperChunks(data);
const cases = [
  { id: "warmup", question: "학습률 warmup은 몇 스텝이고 이후 어떻게 감소해?", facts: ["4000"], pages: [7] },
  { id: "decoding", question: "번역 문장을 생성할 때 탐색 폭과 길이 보정 계수는 얼마야? 후보 길이는 어떻게 제한해?", facts: ["0.6", "50"], pages: [8] },
  { id: "heads", question: "어텐션 헤드가 1개와 32개일 때 BLEU는 각각 얼마이며, 기본 모델보다 얼마나 낮아?", facts: ["24.9", "25.4", "25.8"], pages: [9] },
  { id: "parsing", question: "영문 구문 분석에서 감독학습과 준지도학습의 훈련 문장 수, 어휘 크기, F1 점수를 비교해줘.", facts: ["91.3", "92.7"], pages: [9, 10] },
];
const report = { createdAt: new Date().toISOString(), cli: "codex app-server", reasoning: "low",
  document: "public/attention-is-all-you-need.pdf", methodology: "One run per condition; alternating order; numeric fact string checks ignore thousands separators and are not a semantic quality or citation correctness grade. Model usage is the CLI-reported cumulative total, not estimated source tokens.", results: [] };
let model = process.env.LUMEN_EVAL_MODEL || undefined;
async function run(item, variant, diagnostic = false) {
  const adaptive = variant === "adaptive";
  const initial = diagnostic ? "[p. 1] Abstract\nThe Transformer uses attention for sequence transduction." :
    adaptive ? retrieval.buildInitialRetrievalContext(data, 1, item.question) : context.buildContext(data, 1, item.question);
  const payload = { mode: "chat", title: data.title, page: 1, pageText: "", question: item.question, context: initial,
    history: [], reasoning: "low", ...(model ? { model } : {}), ...(adaptive ? { retrievalSource: source } : {}) };
  const response = await route.POST(new Request("http://127.0.0.1:3000/api/codex", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload),
  }));
  if (!response.ok) throw new Error(await response.text());
  const events = (await response.text()).trim().split("\n").map((line) => JSON.parse(line));
  const answer = events.findLast((event) => event.type === "answer")?.text || "";
  const metrics = events.find((event) => event.type === "metrics");
  if (!model && metrics?.model) model = metrics.model;
  const evidence = initial + (metrics?.retrieval?.returnedChunkIds || []).map((id) => chunks[id]?.text || "").join("\n");
  const result = { case: item.id, variant, diagnostic, question: item.question, answer,
    error: events.find((event) => event.type === "error")?.message,
    metrics, initialEstimatedTokens: ai.estimateTextTokens(initial),
    factChecks: item.facts.map((fact) => ({ fact, inAnswer: answer.replaceAll(",", "").includes(fact), inEvidence: evidence.includes(fact) })),
    expectedPages: item.pages, citedPages: [...new Set([...answer.matchAll(/\[p\.\s*(\d+)\]/g)].map((match) => Number(match[1])))],
    initialContext: initial,
  };
  report.results.push(result);
  await writeFile(output, JSON.stringify(report, null, 2) + "\n");
  console.log(JSON.stringify({ case: item.id, variant, diagnostic, ...metrics, factChecks: result.factChecks }));
}
for (const [i, item] of cases.entries()) {
  for (const variant of i % 2 ? ["adaptive", "baseline"] : ["baseline", "adaptive"]) await run(item, variant);
}
// Separate diagnostic: intentionally incomplete initial context verifies recovery,
// not an ordinary UI performance comparison. The model still decides to use tools.
await run(cases[3], "adaptive", true);
console.log(`Saved ${report.results.length} live runs to ${output}`);
