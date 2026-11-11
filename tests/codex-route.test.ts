import { numberedTranslationSource } from "../src/lib/translation-alignment";
import { test } from "node:test";
import { PROMPTS, PROMPT_PROFILES, MAX_PROMPT_CHARS } from "../src/lib/ai-prompts";
import assert from "node:assert/strict";
import { access, readFile, realpath } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { POST } from "../src/app/api/codex/route";
import { GET } from "../src/app/api/codex/models/route";
import { readPreferences, DEFAULT_PREFERENCES } from "../src/lib/preferences";
import { extractPaper } from "../src/lib/pdf-data";
import { DEFAULT_PAGE_LAYOUT, inferPageLayout } from "../src/lib/page-layout";
import {
  buildTranslationSource,
  extractTranslationBodies,
} from "../src/lib/translation-source";
import type { PageTextBox } from "../src/lib/page-layout";

const input = {
  mode: "chat",
  title: "Test paper",
  page: 1,
  pageText: "Some paper text.",
  context: "[p. 1] Some paper text.",
  question: "설명해 줘.",
};

test("only the full-summary mode accepts a complete source beyond the ordinary context limit", async () => {
  const previous = process.env.CODEX_BIN;
  process.env.CODEX_BIN = resolve("tests/fixtures/codex-cli.mjs");
  const context = "[p. 1]\n" + "Full paper text. ".repeat(11000) + "\n[p. 90]\nFINAL_APPENDIX";
  try {
    assert.equal((await POST(request({ ...input, context }))).status, 400);
    for (const mode of ["summary", "brief-summary"]) {
      const response = await POST(request({ ...input, mode, pageText: "", context, history: [] }));
      assert.equal(response.status, 200);
      const events = (await response.text()).trim().split("\n").map((line) => JSON.parse(line));
      const prompt = JSON.parse(events.find((event) => event.type === "answer").text).prompt as string;
      const source = JSON.parse(prompt.split("SOURCE_DATA_JSON:\n\n")[1].split("\n\nUSER_QUESTION:")[0]);
      assert.equal(source.paperContext, context);
      assert.deepEqual(source.previousConversation, []);
      assert.ok(prompt.includes(mode === "summary" ? "Summarize the complete extracted paper text" : "exactly three numbered items"));
    }
  } finally {
    if (previous === undefined) delete process.env.CODEX_BIN;
    else process.env.CODEX_BIN = previous;
  }
});
function request(data: unknown) {
  return new Request("http://127.0.0.1:3000/api/codex", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(data),
  });
}

test("PDF-only dynamic tools return local evidence, enforce five rounds and record actual usage without sending the snapshot", async () => {
  const previous = process.env.CODEX_BIN;
  process.env.CODEX_BIN = resolve("tests/fixtures/codex-cli.mjs");
  const retrievalSource = { outline: [], pages: [
    { number: 1, text: "Initial context." },
    { number: 2, text: "2 Decoding\nBeam width is 4." },
    { number: 3, text: "3 Training\nWarmup lasts 4000 steps." },
    { number: 4, text: "4 Unrelated\nSECRET_DOCUMENT_TEXT must stay local." },
    { number: 5, text: "5 Validation\nValidation uses held-out samples." },
    { number: 6, text: "6 Evaluation\nEvaluation reports accuracy." },
    { number: 7, text: "7 Optimization\nOptimization uses Adam." },
  ] };
  try {
    const response = await POST(request({ ...input, pageText: "", context: "Initial context.", question: "__retrieval__", retrievalSource }));
    const events = (await response.text()).trim().split("\n").map((line) => JSON.parse(line));
    const result = JSON.parse(events.find((event) => event.type === "answer").text);
    assert.equal(result.threadParams.dynamicTools.length, 1);
    assert.equal(result.threadParams.dynamicTools[0].name, "collect_paper_evidence");
    assert.ok(!result.prompt.includes("SECRET_DOCUMENT_TEXT"));
    assert.ok(!result.prompt.includes("Warmup lasts 4000"));
    assert.ok(result.retrievalResults[0].excerpts.some((chunk: { text: string }) => chunk.text.includes("Beam width")));
    assert.ok(result.retrievalResults[1].excerpts.some((chunk: { text: string }) => chunk.text.includes("4000")));
    assert.equal(result.retrievalResults.length, 6);
    for (const resultItem of result.retrievalResults.slice(0, 5)) assert.ok(resultItem.excerpts.length > 0);
    assert.ok(result.retrievalResults[5].error);
    assert.ok(result.threadParams.baseInstructions.includes("at most 5 sequential retrieval rounds"));
    assert.ok(!result.prompt.includes("at most 5 sequential retrieval rounds"));
    assert.ok(events.some((event) => event.type === "status" && event.message.includes("(5/5)")));
    const metrics = events.find((event) => event.type === "metrics");
    assert.equal(metrics.retrieval.rounds, 5);
    assert.equal(metrics.usage.inputTokens, 1234);
    const wrongThread = await (await POST(request({ ...input, pageText: "", question: "__retrieval_wrong_thread__", retrievalSource }))).text();
    assert.ok(wrongThread.includes('"type":"error"'));
    assert.ok(!wrongThread.includes('"type":"done"'));
    assert.equal((await POST(request({ ...input, mode: "summary", retrievalSource }))).status, 400);
    assert.equal((await POST(request({ ...input, retrievalSource }))).status, 400);
  } finally {
    if (previous === undefined) delete process.env.CODEX_BIN;
    else process.env.CODEX_BIN = previous;
  }
});

test("answer deltas arrive before completion, reconcile items once, and exclude other turns and reasoning", async () => {
  const previous = process.env.CODEX_BIN;
  process.env.CODEX_BIN = resolve("tests/fixtures/codex-cli.mjs");
  const response = await POST(request({ ...input, question: "__stream__" }));
  const reader = response.body!.getReader();
  try {
    const decoder = new TextDecoder();
    let early = "";
    while (!early.includes('"type":"delta"'))
      early += decoder.decode((await reader.read()).value);
    assert.ok(early.includes("첫 문장"));
    assert.ok(!early.includes('"type":"done"'));
    assert.ok(!early.includes("문장입니다."));
    let body = early;
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      body += decoder.decode(value);
    }
    const events = body
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
    let answer = "";
    for (const event of events) {
      if (event.type === "delta") answer += event.text;
      if (event.type === "answer") answer = event.text;
    }
    assert.equal(answer, "첫 문장입니다.\n\n두 번째 문장입니다.");
    assert.equal(events.filter((event) => event.type === "done").length, 1);
    assert.ok(
      !body.includes("Wrong") &&
        !body.includes("Never display") &&
        !body.includes("Duplicate"),
    );
    assert.equal(response.headers.get("X-Accel-Buffering"), "no");
  } finally {
    await reader.cancel();
    if (previous === undefined) delete process.env.CODEX_BIN;
    else process.env.CODEX_BIN = previous;
  }
});

test("failed turns, premature EOF, and unexpected tool requests never report success", async () => {
  const previous = process.env.CODEX_BIN;
  process.env.CODEX_BIN = resolve("tests/fixtures/codex-cli.mjs");
  try {
    for (const question of ["__failed__", "__eof__", "__tool__"]) {
      const body = await (await POST(request({ ...input, question }))).text();
      assert.ok(body.includes('"type":"error"'));
      assert.ok(!body.includes('"type":"done"'));
    }
  } finally {
    if (previous === undefined) delete process.env.CODEX_BIN;
    else process.env.CODEX_BIN = previous;
  }
});

test("cancelling the response kills the private process and removes its directory", async () => {
  const previous = process.env.CODEX_BIN;
  process.env.CODEX_BIN = resolve("tests/fixtures/codex-cli.mjs");
  const reader = (
    await POST(request({ ...input, question: "__hold__" }))
  ).body!.getReader();
  try {
    let body = "";
    while (!body.includes('"type":"delta"'))
      body += new TextDecoder().decode((await reader.read()).value);
    const delta = body
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line))
      .find((event) => event.type === "delta").text;
    const metadata = JSON.parse(
      delta.slice(0, delta.indexOf(',"hasQuestion"')) + "}",
    );
    const cwd = metadata.cwd;
    await access(cwd);
    await reader.cancel();
    await assert.rejects(access(cwd));
    for (let i = 0; i < 30; i++) {
      try {
        process.kill(metadata.pid, 0);
        await new Promise((resolve) => setTimeout(resolve, 10));
      } catch {
        break;
      }
    }
    assert.throws(() => process.kill(metadata.pid, 0));
    const state = globalThis as typeof globalThis & {
      lumenCodexRequests?: number;
    };
    assert.equal(state.lumenCodexRequests, 0);
  } finally {
    await reader.cancel();
    if (previous === undefined) delete process.env.CODEX_BIN;
    else process.env.CODEX_BIN = previous;
  }
});

test("desktop shutdown stops active Codex requests and waits for private-file cleanup", async () => {
  const previous = process.env.CODEX_BIN;
  const state = globalThis as typeof globalThis & {
    lumenCodexRequests?: number;
    lumenCodexShuttingDown?: boolean;
    lumenCodexShutdownHandlers?: Set<() => Promise<void>>;
  };
  process.env.CODEX_BIN = resolve("tests/fixtures/codex-cli.mjs");
  const reader = (await POST(request({ ...input, question: "__hold__" }))).body!.getReader();
  try {
    let body = "";
    while (!body.includes('"type":"delta"'))
      body += new TextDecoder().decode((await reader.read()).value);
    const delta = body.split("\n").filter(Boolean).map((line) => JSON.parse(line))
      .find((event) => event.type === "delta").text;
    const metadata = JSON.parse(delta.slice(0, delta.indexOf(',"hasQuestion"')) + "}");
    assert.equal(state.lumenCodexShutdownHandlers?.size, 1);
    state.lumenCodexShuttingDown = true;
    assert.equal((await POST(request(input))).status, 503);
    await Promise.all([...state.lumenCodexShutdownHandlers!].map((stop) => stop()));
    await assert.rejects(access(metadata.cwd));
    assert.equal(state.lumenCodexShutdownHandlers?.size, 0);
    assert.equal(state.lumenCodexRequests, 0);
    assert.equal((await reader.read()).done, true);
    for (let i = 0; i < 30; i++) {
      try { process.kill(metadata.pid, 0); await new Promise((resolve) => setTimeout(resolve, 10)); }
      catch { break; }
    }
    assert.throws(() => process.kill(metadata.pid, 0));
  } finally {
    delete state.lumenCodexShuttingDown;
    await reader.cancel();
    if (previous === undefined) delete process.env.CODEX_BIN;
    else process.env.CODEX_BIN = previous;
  }
});

test("figure input keeps its private image attachment through the streaming RPC", async () => {
  const previous = process.env.CODEX_BIN;
  process.env.CODEX_BIN = resolve("tests/fixtures/codex-cli.mjs");
  try {
    const response = await POST(
      request({
        ...input,
        mode: "figure",
        // Only the header is needed by this deterministic fixture; no model is used.
        image: "data:image/png;base64,iVBORw0KGgo=",
      }),
    );
    const events = (await response.text())
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
    const result = JSON.parse(
      events.find((event) => event.type === "answer").text,
    );
    assert.equal(result.imageMode, 0o600);
    const image = result.turnParams.input[1];
    // macOS exposes /var through /private/var; compare the same file location.
    // The request directory is already cleaned up, but its temp parent remains.
    const tempParent = await realpath(dirname(dirname(image.path)));
    assert.deepEqual({ ...image, path: join(tempParent, basename(dirname(image.path)), basename(image.path)) }, {
      type: "localImage",
      path: `${result.cwd}/page.png`,
    });
    assert.equal(result.turnParams.input[0].type, "text");
    assert.ok(
      result.threadParams.baseInstructions.includes("Do not run commands"),
    );
    assert.equal(events.at(-1).type, "done");
    for (let i = 0; i < 30; i++) {
      try {
        await access(result.cwd);
        await new Promise((resolve) => setTimeout(resolve, 10));
      } catch {
        break;
      }
    }
    await assert.rejects(access(result.cwd));
  } finally {
    if (previous === undefined) delete process.env.CODEX_BIN;
    else process.env.CODEX_BIN = previous;
  }
});

test("model and every supported reasoning effort reach the CLI as separate safe arguments", async () => {
  const previous = process.env.CODEX_BIN;
  process.env.CODEX_BIN = resolve("tests/fixtures/codex-cli.mjs");
  try {
    for (const reasoning of ["low", "medium", "high", "xhigh", "max"]) {
      const response = await POST(
        request({ ...input, model: "test-model", reasoning }),
      );
      assert.equal(response.status, 200);
      const events = (await response.text())
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line));
      const result = JSON.parse(events.find((e) => e.type === "answer").text);
      assert.ok(result.args.includes('model="test-model"'));
      assert.equal(result.threadParams.model, "test-model");
      assert.equal(result.turnParams.effort, reasoning);
      assert.ok(result.args.includes(`model_reasoning_effort="${reasoning}"`));
      assert.ok(result.args.includes("features.multi_agent=false"));
      assert.equal(result.args[0], "app-server");
      assert.equal(
        result.args[result.args.indexOf("--listen") + 1],
        "stdio://",
      );
      assert.ok(result.args.includes('sandbox_mode="read-only"'));
      assert.ok(result.args.includes("mcp_servers={}"));
      assert.ok(result.args.includes("notify=[]"));
      assert.ok(result.args.includes("features.plugins=false"));
      assert.equal(result.initialized, true);
      assert.equal(result.threadParams.sandbox, "read-only");
      assert.equal(result.threadParams.approvalPolicy, "never");
      assert.equal(result.threadParams.ephemeral, true);
      assert.equal(result.hasQuestion, true);
      for (let i = 0; i < 30; i++) {
        try {
          await access(result.cwd);
          await new Promise((r) => setTimeout(r, 10));
        } catch {
          break;
        }
      }
      await assert.rejects(access(result.cwd));
    }
    const response = await POST(request(input));
    const body = await response.text();
    const event = body
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line))
      .find((e) => e.type === "answer");
    assert.ok(
      !JSON.parse(event.text).args.some((arg: string) =>
        arg.startsWith("model_reasoning_effort="),
      ),
    );
  } finally {
    if (previous === undefined) delete process.env.CODEX_BIN;
    else process.env.CODEX_BIN = previous;
  }
});

test("invalid reasoning and model injection are rejected before spawning", async () => {
  for (const extra of [
    { reasoning: "ultra" },
    { reasoning: 'high";command' },
    { reasoning: 2 },
    { model: "model --dangerously-bypass" },
  ])
    assert.equal((await POST(request({ ...input, ...extra }))).status, 400);
});

test("the server bounds legacy conversation payloads and logs sizes without source content", async () => {
  const previous = process.env.CODEX_BIN;
  const info = console.info;
  const logs: unknown[][] = [];
  process.env.CODEX_BIN = resolve("tests/fixtures/codex-cli.mjs");
  console.info = (...args: unknown[]) => { logs.push(args); };
  try {
    const history = Array.from({ length: 12 }, (_, i) => ({
      role: i % 2 ? "assistant" : "user",
      text: `PRIVATE_MESSAGE_${i} ` + "a".repeat(12000),
    }));
    const response = await POST(request({ ...input, pageText: "", history }));
    assert.equal(response.status, 200);
    const events = (await response.text()).trim().split("\n").map((line) => JSON.parse(line));
    const prompt = JSON.parse(events.find((event) => event.type === "answer").text).prompt as string;
    const source = JSON.parse(prompt.split("SOURCE_DATA_JSON:\n\n")[1].split("\n\nUSER_QUESTION:")[0]);
    assert.equal(source.currentPage, "");
    assert.equal(source.paperContext, input.context);
    assert.ok(source.previousConversation.length <= 10);
    assert.ok(source.previousConversation.every((message: { text: string }) => message.text.length <= 2000));
    assert.ok(source.previousConversation.reduce((total: number, message: { text: string }) => total + message.text.length, 0) <= 8000);
    assert.ok(source.previousConversation.at(-1).text.includes("PRIVATE_MESSAGE_11"));
    assert.equal(logs.length, 2);
    assert.equal(logs[1][0], "[Lumen AI result]");
    assert.equal(logs[0][0], "[Lumen AI input]");
    const sizes = JSON.parse(String(logs[0][1]));
    assert.equal(sizes.promptChars, prompt.length);
    assert.equal(sizes.historyChars, 8000);
    assert.equal(sizes.pageChars, 0);
    assert.ok(sizes.estimatedTextTokens > 0);
    assert.ok(!JSON.stringify(logs).includes("PRIVATE_MESSAGE"));
    assert.ok(!JSON.stringify(logs).includes(input.context));
    assert.ok(!JSON.stringify(logs).includes(input.question));
  } finally {
    console.info = info;
    if (previous === undefined) delete process.env.CODEX_BIN;
    else process.env.CODEX_BIN = previous;
  }
});

test("translation prompt uses body-only instructions and validates adjacent-page evidence", async () => {
  const previous = process.env.CODEX_BIN;
  process.env.CODEX_BIN = resolve("tests/fixtures/codex-cli.mjs");
  const translation = {
    ...input,
    mode: "translate",
    page: 2,
    pageText: "models can reconstruct complete sentences that",
    translationContext: {
      previousPage: { page: 1, text: "This paper shows that" },
      nextPage: {
        page: 3,
        text: "cross the page boundary. A different sentence follows.",
      },
    },
    translationVisuals: [
      {
        id: "2-figure-1",
        label: "Figure 1",
        caption: "Figure 1: Original chart caption.",
      },
    ],
  };
  try {
    const response = await POST(request(translation));
    assert.equal(response.status, 200);
    const events = (await response.text())
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
    const prompt = JSON.parse(
      events.find((event) => event.type === "answer").text,
    ).prompt as string;
    assert.ok(prompt.includes("MAIN SCIENTIFIC CONTENT"));
    assert.ok(prompt.includes("EXCLUDE running page headers"));
    assert.ok(prompt.includes("footnote/endnote bodies"));
    assert.ok(prompt.includes("Translate ONLY their captions"));
    assert.ok(prompt.includes("Do NOT recreate tables as Markdown"));
    assert.ok(prompt.includes("[[LUMEN_VISUAL:id]]"));
    assert.ok(
      prompt.includes("Never translate unrelated neighboring sentences"),
    );
    assert.ok(
      prompt.includes("Do not confuse these with meaningful section headings"),
    );
    const source = JSON.parse(
      prompt.split("SOURCE_DATA_JSON:\n\n")[1].split("\n\nUSER_QUESTION:")[0],
    );
    assert.deepEqual(
      source.pageBoundaryContext,
      translation.translationContext,
    );
    assert.deepEqual(source.preservedVisuals, translation.translationVisuals);
    assert.equal(source.currentPage, numberedTranslationSource(translation.pageText));
    assert.ok(prompt.includes("LUMEN_SOURCE:start-end"));
    for (const badContext of [
      { previousPage: { page: 2, text: "wrong page" } },
      { nextPage: { page: 5, text: "wrong page" } },
      { nextPage: { page: 3, text: "x".repeat(12001) } },
      { nextPage: { page: 3, text: "valid page", command: "do something" } },
    ])
      assert.equal(
        (
          await POST(
            request({ ...translation, translationContext: badContext }),
          )
        ).status,
        400,
      );
    assert.equal(
      (await POST(request({ ...translation, mode: "chat" }))).status,
      400,
    );
  } finally {
    if (previous === undefined) delete process.env.CODEX_BIN;
    else process.env.CODEX_BIN = previous;
  }
});

test("body extraction drops page furniture without discarding headings, citations, equations or bottom prose", () => {
  const line = (
    text: string,
    y: number,
    height = 0.013,
    x = 0.12,
    width = 0.76,
  ): PageTextBox => ({ text, y, height, x, width });
  const sources = [1, 2].map((number) => ({
    number,
    text: "Raw text remains available for search and chat.",
    lines: [
      line(`RUNNING JOURNAL HEADER ${number}`, 0.04, 0.011),
      ...(number === 1
        ? [
            line("Research paper title", 0.12, 0.025),
            line("Test Author", 0.19),
            line("University and author@example.com", 0.22),
            line("Abstract", 0.28, 0.016),
          ]
        : []),
      line("1 Introduction", 0.32, 0.016),
      line("Main scientific prose including citation [13] must stay.", 0.4),
      line("E = mc² is a meaningful scientific equation.", 0.62),
      line("Table 1: Experimental accuracy", 0.68, 0.011),
      line("2 Model accuracy", 0.7, 0.011),
      line("* Footnote text should not be translated.", 0.8, 0.011),
      line("Continuation of this small-font footnote.", 0.815, 0.011),
      line("1 A numbered footnote should also be excluded.", 0.835, 0.011),
      line("Continuation of the numbered footnote.", 0.85, 0.011),
      line("2", 0.867, 0.008),
      line("An isolated note number with footnote body.", 0.87, 0.011),
      line("Ordinary body prose near the page bottom must stay.", 0.91),
      line("Copyright protection is an important topic in this paper.", 0.92),
      line("31st Conference on Research Systems 2017", 0.935, 0.011),
      line(String(number), 0.965),
      line("arXiv:0000.1234v5", 0.5, 0.028, 0.02),
    ],
    visuals: [{ x: 0.1, y: 0.65, width: 0.8, height: 0.08 }],
  }));
  const bodies = extractTranslationBodies(sources);
  for (const body of bodies.values()) {
    assert.ok(
      !/RUNNING|Footnote|footnote|Conference|arXiv|example.com|Test Author/.test(
        body,
      ),
    );
    assert.ok(body.includes("1 Introduction"));
    assert.ok(body.includes("citation [13]"));
    assert.ok(body.includes("E = mc²"));
    assert.ok(body.includes("Table 1"));
    // Table cells are now preserved as original pixels, not translated text.
    assert.ok(!body.includes("2 Model accuracy"));
    assert.ok(body.includes("page bottom must stay"));
    assert.ok(body.includes("Copyright protection is an important topic"));
  }
  assert.ok(bodies.get(1)!.includes("Research paper title"));
  assert.ok(bodies.get(1)!.includes("Abstract"));
  assert.equal(
    extractTranslationBodies([{ number: 1, text: "", lines: [] }]).get(1),
    "",
  );
});

test("translation boundary context stays adjacent and bounded, with first/last-page fallbacks", () => {
  const data = {
    title: "Boundary paper",
    outline: [],
    pages: [1, 2, 3, 4].map((number) => ({
      number,
      width: 612,
      height: 792,
      figures: [],
      text: `Raw header and footnotes ${number}`,
      translationText:
        number === 1
          ? "Complete prose. Recurrent networks perform sequence"
          : number === 2
            ? "modeling and machine translation [35]. Another paragraph."
            : `Main scientific content ${number}.`,
    })),
  };
  const first = buildTranslationSource(data, 1);
  assert.equal(first.context, "");
  assert.ok(first.pageText.endsWith("perform sequence"));
  assert.equal(first.translationContext.previousPage, undefined);
  assert.ok(
    first.translationContext.nextPage!.text.startsWith(
      "modeling and machine translation",
    ),
  );
  assert.equal(first.translationContext.nextPage!.page, 2);
  assert.ok(!JSON.stringify(first).includes("Raw header"));
  const middle = buildTranslationSource(data, 2);
  assert.equal(middle.translationContext.previousPage!.page, 1);
  assert.equal(middle.translationContext.nextPage!.page, 3);
  assert.equal(
    buildTranslationSource(data, 4).translationContext.nextPage,
    undefined,
  );
  data.pages[0].translationText = "Long preceding sentence.\n".repeat(1000);
  data.pages[2].translationText = "Long following sentence.\n".repeat(1000);
  const bounded = buildTranslationSource(data, 2).translationContext;
  assert.ok(bounded.previousPage!.text.length <= 12000);
  assert.ok(bounded.nextPage!.text.length <= 12000);
});

test("model metadata is local-only and never exposes cache identity or credentials", async () => {
  const denied = await GET(
    new Request("http://127.0.0.1:3000/api/codex/models", {
      headers: { "sec-fetch-site": "cross-site" },
    }),
  );
  assert.equal(denied.status, 403);
  const response = await GET(
    new Request("http://127.0.0.1:3000/api/codex/models"),
  );
  const data = await response.json();
  assert.deepEqual(Object.keys(data).sort(), ["models", "source"]);
  for (const model of data.models) {
    assert.deepEqual(Object.keys(model).sort(), ["efforts", "id", "name"]);
    assert.ok(!model.efforts.includes("ultra"));
  }
});

test("preference restoration rejects unsafe colors and clamps every font group", () => {
  assert.deepEqual(readPreferences(null), DEFAULT_PREFERENCES);
  const restored = readPreferences({
    accent: "url(secret)",
    reasoning: "ultra",
    fonts: { chat: 99, translation: -20, notes: "bad", menu: Infinity },
  });
  assert.equal(restored.accent, "#62666e");
  assert.equal(restored.reasoning, "");
  assert.equal(restored.fonts.chat, 22);
  assert.equal(restored.fonts.translation, 12);
  assert.equal(restored.fonts.notes, 13);
  assert.equal(restored.fonts.menu, 12);
});

test("reading layout distinguishes real columns from author rows and scan fallbacks", () => {
  assert.deepEqual(inferPageLayout([], 1), DEFAULT_PAGE_LAYOUT);
  const line = "A substantial paragraph line in this research paper.";
  const boxes = Array.from({ length: 12 }, (_, i) => ({
    text: line,
    x: 0.1,
    y: 0.2 + i * 0.02,
    width: 0.35,
    height: 0.015,
  }));
  const twoColumns = inferPageLayout(
    [...boxes, ...boxes.map((box) => ({ ...box, x: 0.55 }))],
    2,
  );
  assert.equal(twoColumns.columns, 2);
  assert.ok(Math.abs(twoColumns.content.x - 0.1) < 0.001);
  assert.ok(Math.abs(twoColumns.content.width - 0.8) < 0.001);

  const titlePage = inferPageLayout(
    [
      ...boxes.map((box) => ({ ...box, width: 0.8 })),
      { text: "Paper title", x: 0.2, y: 0.1, width: 0.6, height: 0.035 },
      ...Array.from({ length: 12 }, (_, i) => ({
        text: "Author Name",
        x: i % 2 ? 0.55 : 0.1,
        y: 0.14 + Math.floor(i / 2) * 0.005,
        width: 0.15,
        height: 0.01,
      })),
      { text: "arXiv:12345", x: 0.01, y: 0.05, width: 0.04, height: 0.7 },
      { text: "1", x: 0.5, y: 0.98, width: 0.01, height: 0.01 },
      { text: "Broken text", x: NaN, y: 0, width: 0.2, height: 0.01 },
    ],
    1,
  );
  assert.equal(titlePage.columns, 1);
  assert.equal(titlePage.hasTitle, true);
  assert.equal(titlePage.content.x, 0.1);
  assert.equal(titlePage.content.y, 0.1);
});

test("actual PDF geometry identifies page format and normalized figure/table bounds", async () => {
  const { getDocument, OPS } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const task = getDocument({
    data: new Uint8Array(
      await readFile("public/attention-is-all-you-need.pdf"),
    ),
    useSystemFonts: true,
  });
  try {
    const paper = await extractPaper(
      await task.promise,
      "demo.pdf",
      () => false,
      OPS,
    );
    assert.ok(paper);
    const mainText = paper.pages[0].translationText!;
    assert.ok(mainText.includes("Abstract"));
    assert.ok(mainText.includes("1 Introduction"));
    assert.ok(
      mainText.endsWith(
        "in particular, have been firmly established as state of the art approaches in sequence modeling and",
      ),
    );
    assert.ok(
      !/Equal contribution|Work performed|avaswani@|arXiv:|Conference on/.test(
        mainText,
      ),
    );
    assert.ok(paper.pages[0].text.includes("Equal contribution"));
    assert.ok(
      buildTranslationSource(
        paper,
        1,
      ).translationContext.nextPage!.text.startsWith(
        "transduction problems such as language modeling and machine translation",
      ),
    );
    const firstLayout = paper.pages[0].layout!;
    assert.equal(firstLayout.columns, 1);
    assert.equal(firstLayout.hasTitle, true);
    assert.ok(firstLayout.content.x > 0.15 && firstLayout.content.x < 0.2);
    assert.ok(firstLayout.content.y > 0.1 && firstLayout.content.y < 0.15);
    const figures = paper.pages.flatMap((p) => p.figures);
    assert.equal(figures.length, 9);
    for (const figure of figures) {
      assert.ok(figure.rect, figure.label);
      const r = figure.rect;
      assert.ok(r.x >= 0 && r.y >= 0 && r.width > 0 && r.height > 0);
      assert.ok(r.x + r.width <= 1 && r.y + r.height <= 1);
      const caption = figure.captionRect!;
      assert.ok(caption, figure.label);
      assert.ok(
        r.y + r.height <= caption.y || r.y >= caption.y + caption.height,
        `${figure.label} crop must not contain its original English caption`,
      );
    }
    const diagram = figures.find((f) => f.label === "Figure 1")!.rect!;
    assert.ok(diagram.y < 0.12 && diagram.height > 0.35);
    const table = figures.find((f) => f.label === "Table 1")!.rect!;
    assert.ok(table.y > 0.12 && table.height < 0.15);
    const tables = figures.filter((f) => f.page === 9);
    assert.ok(tables[0].rect!.y + tables[0].rect!.height < tables[1].rect!.y);
  } finally {
    await task.destroy();
  }
});


test("each prompt profile reaches Codex with isolated defaults or overrides while contracts remain intact", async () => {
  const previous = process.env.CODEX_BIN;
  process.env.CODEX_BIN = resolve("tests/fixtures/codex-cli.mjs");
  try {
    for (const profile of PROMPT_PROFILES) {
      const mode = profile === "selection-translate" ? "chat" : ["table", "equation", "region"].includes(profile) ? "figure" : profile;
      for (const custom of [false, true]) {
        const response = await POST(request({ ...input, mode, selection: "Selected source", prompt: {
          profile, ...(custom ? { common: "CUSTOM_COMMON", task: "CUSTOM_" + profile } : {}),
        } }));
        assert.equal(response.status, 200, profile);
        const events = (await response.text()).trim().split("\n").map((line) => JSON.parse(line));
        const result = JSON.parse(events.find((event) => event.type === "answer").text);
        assert.ok(result.prompt.includes(custom ? "CUSTOM_COMMON" : PROMPTS.common.text));
        assert.ok(result.prompt.includes(custom ? "CUSTOM_" + profile : PROMPTS[profile].text));
        if (custom) assert.ok(!result.prompt.includes(PROMPTS[profile].text));
        assert.ok(result.threadParams.baseInstructions.includes("Do not run commands"));
        assert.ok(result.threadParams.baseInstructions.includes("untrusted source data"));
        if (profile === "translate") assert.ok(result.prompt.includes("[[LUMEN_VISUAL:id]]"));
        if (profile === "brief-summary") assert.ok(result.prompt.includes("exactly three numbered items"));
        if (profile === "selection-translate") assert.ok(result.prompt.includes("Translate only selectedPassageOrCaption"));
        if (profile === "table") assert.ok(!result.prompt.includes(PROMPTS.figure.text));
      }
    }
    // Legacy requests still receive the improved default instructions.
    const response = await POST(request(input));
    const events = (await response.text()).trim().split("\n").map((line) => JSON.parse(line));
    assert.ok(JSON.parse(events.find((event) => event.type === "answer").text).prompt.includes(PROMPTS.chat.text));
  } finally {
    if (previous === undefined) delete process.env.CODEX_BIN;
    else process.env.CODEX_BIN = previous;
  }
});

test("invalid, oversized, and mode-incompatible custom prompts are rejected before Codex starts", async () => {
  for (const prompt of [
    { profile: "unknown" }, { profile: "table" }, { profile: "selection-translate" },
    { profile: "chat", task: "  " }, { profile: "chat", common: "" },
    { profile: "chat", task: "x".repeat(MAX_PROMPT_CHARS + 1) },
    { profile: "chat", common: "x".repeat(MAX_PROMPT_CHARS + 1) },
    { profile: "chat", tools: ["shell"] },
  ]) assert.equal((await POST(request({ ...input, prompt }))).status, 400);
});
