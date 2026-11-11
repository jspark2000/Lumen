import { test, expect, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import type { AnalysisRequest, AnalysisResponse } from "../src/lib/pdf-analysis-protocol";
import type { PaperAnalysis } from "../src/lib/pdf-analysis";
import { extractPaper } from "../src/lib/pdf-data";

type Probe = {
  worker: Worker;
  requests: { id: number; type: string; number?: number }[];
  replies: number[];
  result?: PaperAnalysis;
  terminated: boolean;
  busy: boolean;
  done: boolean;
};
type ProbeWindow = Window & { lumenAnalysisProbe: Probe[] };

async function observeAnalysis(page: Page, holdFirst = false, holdAfterFirst = false) {
  await page.route("**/api/codex/status", (route) => route.fulfill({
    json: { installed: true, authenticated: true, message: "Test" },
  }));
  await page.route("**/api/codex/models", (route) => route.fulfill({
    json: { models: [], source: "test" },
  }));
  await page.addInitScript(({ holdFirst, holdAfterFirst }) => {
    localStorage.clear();
    const state = window as unknown as ProbeWindow;
    state.lumenAnalysisProbe = [];
    const NativeWorker = window.Worker;
    window.Worker = class extends NativeWorker {
      private probe?: Probe;

      constructor(url: string | URL, options?: WorkerOptions) {
        super(url, options);
        if (options?.name !== "lumen-pdf-analysis") return;
        const probe: Probe = {
          worker: this, requests: [], replies: [], terminated: false, busy: false, done: false,
        };
        this.probe = probe;
        state.lumenAnalysisProbe.push(probe);
        this.addEventListener("message", ({ data }: MessageEvent<AnalysisResponse>) => {
          if (data.id === -1) { probe.busy = true; return; }
          if (data.id === -2) { probe.done = true; return; }
          probe.replies.push(data.id);
          if ("result" in data && typeof data.result === "object" && data.result && "pages" in data.result) probe.result = data.result;
        });
      }

      postMessage(message: AnalysisRequest, transferOrOptions: Transferable[] | StructuredSerializeOptions = []) {
        this.probe?.requests.push({
          id: message.id, type: message.type,
          number: message.type === "page" ? message.input.number : message.type === "visuals" ? message.number : undefined,
        });
        // Keep requests pending to exercise switching/error handling mid-analysis.
        if (holdAfterFirst && this.probe && message.type === "page" && message.input.number > 1) return;
        if (holdFirst && this.probe && this.probe === state.lumenAnalysisProbe[0]) return;
        if (Array.isArray(transferOrOptions)) super.postMessage(message, transferOrOptions);
        else super.postMessage(message, transferOrOptions);
      }

      terminate() {
        if (this.probe) this.probe.terminated = true;
        super.terminate();
      }
    };
  }, { holdFirst, holdAfterFirst });
}

test("the real analysis worker preserves every page's text, layout, crops and translation body", async ({ page }) => {
  await observeAnalysis(page);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/");
  await expect(page.getByRole("button", { name: "1페이지 번역", exact: true })).toBeEnabled();
  const actual = await page.evaluate(() => {
    const probe = (window as unknown as ProbeWindow).lumenAnalysisProbe[0];
    return { requests: probe.requests, replies: probe.replies, result: probe.result, terminated: probe.terminated };
  });
  expect(actual.requests.filter((request) => request.type === "page").map((request) => request.number).sort((a, b) => a! - b!))
    .toEqual(Array.from({ length: 15 }, (_, i) => i + 1));
  expect(actual.requests.some((request) => request.type === "visuals")).toBe(true);
  expect(actual.requests.at(-1)?.type).toBe("finish");
  expect(actual.replies).toHaveLength(actual.requests.length);
  expect(actual.terminated).toBe(true);
  const { getDocument, OPS } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const task = getDocument({
    data: new Uint8Array(await readFile("public/attention-is-all-you-need.pdf")),
    useSystemFonts: true,
  });
  try {
    const expected = await extractPaper(await task.promise, "demo.pdf", () => false, OPS);
    expect(actual.result?.pages).toEqual(expected?.pages);
  } finally {
    await task.destroy();
  }
  expect(errors).toEqual([]);
});

test("a busy analysis worker leaves selection, zoom and navigation responsive and terminates on PDF switch", async ({ page }) => {
  await observeAnalysis(page, true);
  await page.goto("/");
  await page.waitForFunction(() => (window as unknown as ProbeWindow).lumenAnalysisProbe[0]?.requests.length > 0);
  await expect(page.locator('[data-page="1"] .textLayer')).toBeVisible();
  const workers = await Promise.all(page.workers().map(async (worker) => ({
    worker, name: await worker.evaluate(() => self.name),
  })));
  const worker = workers.find(({ name }) => name === "lumen-pdf-analysis")?.worker;
  expect(worker).toBeDefined();
  await worker!.evaluate(() => {
    setTimeout(() => {
      self.postMessage({ id: -1 });
      const until = performance.now() + 10000;
      while (performance.now() < until) { /* Simulate expensive synchronous analysis. */ }
      self.postMessage({ id: -2 });
    }, 0);
  });
  await page.waitForFunction(() => (window as unknown as ProbeWindow).lumenAnalysisProbe[0].busy);
  await expect(page.getByRole("button", { name: "1페이지 번역", exact: true })).toBeDisabled();
  const text = page.locator('[data-page="1"] .textLayer span').filter({ hasText: "dominant sequence transduction" }).first();
  const box = (await text.boundingBox())!;
  await page.mouse.move(box.x + 1, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width - 1, box.y + box.height / 2, { steps: 8 });
  await page.mouse.up();
  await expect(page.getByRole("toolbar", { name: "선택한 문장 작업" })).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "확대", exact: true }).click();
  await expect(page.getByRole("button", { name: "110%", exact: true })).toBeVisible();
  const input = page.getByRole("textbox", { name: "페이지 번호" });
  await input.fill("4");
  await input.press("Enter");
  await expect(input).toHaveValue("4");
  await expect(page.locator('[data-page="4"] .textLayer')).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as ProbeWindow).lumenAnalysisProbe[0].done)).toBe(false);
  await page.getByLabel("PDF 파일 선택", { exact: true }).setInputFiles({
    name: "worker-switch.pdf", mimeType: "application/pdf",
    buffer: await readFile("public/attention-is-all-you-need.pdf"),
  });
  await expect(page.locator(".sidebar-paper p")).toHaveText("worker-switch.pdf");
  await expect(page.getByRole("button", { name: "1페이지 번역", exact: true })).toBeEnabled();
  const lifecycle = await page.evaluate(() => (window as unknown as ProbeWindow).lumenAnalysisProbe.map((probe) => ({
    terminated: probe.terminated, replies: probe.replies.length, done: probe.done,
  })));
  expect(lifecycle).toHaveLength(2);
  expect(lifecycle[0]).toEqual({ terminated: true, replies: 0, done: false });
  expect(lifecycle[1].terminated).toBe(true);
});

test("a worker failure releases pending work and a new PDF can be analyzed", async ({ page }) => {
  await observeAnalysis(page, true);
  await page.goto("/");
  await page.waitForFunction(() => (window as unknown as ProbeWindow).lumenAnalysisProbe[0]?.requests.length > 0);
  await page.evaluate(() => {
    (window as unknown as ProbeWindow).lumenAnalysisProbe[0].worker.dispatchEvent(
      new ErrorEvent("error", { message: "Analysis fixture failure", cancelable: true }),
    );
  });
  await expect(page.getByText("PDF 본문 분석에 실패했습니다. 다른 PDF를 열어 주세요.", { exact: true })).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as ProbeWindow).lumenAnalysisProbe[0].terminated)).toBe(true);
  await page.getByLabel("PDF 파일 선택", { exact: true }).setInputFiles({
    name: "worker-recovery.pdf", mimeType: "application/pdf",
    buffer: await readFile("public/attention-is-all-you-need.pdf"),
  });
  await expect(page.getByRole("button", { name: "1페이지 번역", exact: true })).toBeEnabled();
  await expect(page.locator(".sidebar-paper p")).toHaveText("worker-recovery.pdf");
});


test("a completed page can be explained before whole-paper analysis is ready", async ({ page }) => {
  await observeAnalysis(page, false, true);
  let calls = 0;
  await page.route("**/api/codex", route => {
    calls++;
    return route.fulfill({ contentType: "application/x-ndjson", body: '{"type":"answer","text":"현재 페이지의 설명입니다."}\n{"type":"done"}\n' });
  });
  await page.goto("/");
  await page.waitForFunction(() => (window as unknown as ProbeWindow).lumenAnalysisProbe[0]?.requests.some(request => request.type === "preview"));
  await expect(page.getByRole("button", { name: "1페이지 번역", exact: true })).toBeDisabled();
  const text = page.locator('[data-page="1"] .textLayer span').filter({ hasText: "dominant sequence transduction" }).first();
  const box = (await text.boundingBox())!;
  await page.mouse.move(box.x + 1, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width - 1, box.y + box.height / 2, { steps: 8 });
  await page.mouse.up();
  await page.getByRole("toolbar", { name: "선택한 문장 작업" }).getByRole("button", { name: "쉬운 설명", exact: true }).click();
  await expect(page.locator(".explanation-answer")).toContainText("현재 페이지의 설명");
  expect(calls).toBe(1);
  expect(await page.evaluate(() => (window as unknown as ProbeWindow).lumenAnalysisProbe[0].requests.some(request => request.type === "finish"))).toBe(false);
});

test("reopening identical PDF bytes reuses persisted analysis and changed bytes invalidate it", async ({ page }) => {
  await observeAnalysis(page);
  await page.goto("/");
  await expect(page.getByRole("button", { name: "1페이지 번역", exact: true })).toBeEnabled();
  await expect.poll(() => page.evaluate(() => new Promise<number>(resolve => {
    const request = indexedDB.open("lumen-reader", 2);
    request.onsuccess = () => { const db = request.result; const count = db.transaction("analysis").objectStore("analysis").count(); count.onsuccess = () => { db.close(); resolve(count.result); }; };
  }))).toBe(1);
  await page.reload();
  await expect(page.getByRole("button", { name: "1페이지 번역", exact: true })).toBeEnabled();
  expect(await page.evaluate(() => (window as unknown as ProbeWindow).lumenAnalysisProbe.length)).toBe(0);
  expect(await page.evaluate(() => performance.getEntriesByName("lumen:pdf-cache-hit").length)).toBe(1);
  await page.getByLabel("PDF 파일 선택", { exact: true }).setInputFiles({ name: "attention-is-all-you-need.pdf", mimeType: "application/pdf", buffer: await readFile("tests/fixtures/page-boundary.pdf") });
  await expect(page.locator(".paper-page-count")).toHaveText("3페이지");
  await expect(page.getByRole("button", { name: "1페이지 번역", exact: true })).toBeEnabled();
  expect(await page.evaluate(() => (window as unknown as ProbeWindow).lumenAnalysisProbe.length)).toBe(1);
});
