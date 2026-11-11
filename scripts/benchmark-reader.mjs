// Repeatable local benchmark. AI responses are mocked; no Codex usage occurs.
import { chromium } from "@playwright/test";
import { syntheticPdf } from "./benchmark-pdf.mjs";
const pageCount = Number(process.env.BENCHMARK_PAGES || 15);
if (![15, 100, 300].includes(pageCount)) throw new Error("BENCHMARK_PAGES must be 15, 100 or 300");

const browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_CHANNEL ? { channel: process.env.PLAYWRIGHT_CHANNEL } : {}) });
try {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 1000 },
    deviceScaleFactor: 2,
  });
  const page = await context.newPage();
  page.setDefaultTimeout(120000);
  if (process.env.BENCHMARK_PAGES) await page.route("**/attention-is-all-you-need.pdf", route => route.fulfill({ contentType: "application/pdf", body: syntheticPdf(pageCount) }));
  await page.addInitScript(() => {
    localStorage.clear();
    Object.defineProperty(navigator, "hardwareConcurrency", { get: () => 2 });
    Object.defineProperty(navigator, "deviceMemory", { get: () => 2 });
    window.lumenBenchmark = {
      cardLayoutReads: 0,
      storageWrites: 0,
      longTasks: 0,
    };
    const original = Element.prototype.getBoundingClientRect;
    Element.prototype.getBoundingClientRect = function (...args) {
      if (this.classList?.contains("pdf-card"))
        window.lumenBenchmark.cardLayoutReads++;
      return original.apply(this, args);
    };
    const originalSetItem = Storage.prototype.setItem;
    Storage.prototype.setItem = function (...args) {
      window.lumenBenchmark.storageWrites++;
      return originalSetItem.apply(this, args);
    };
    new PerformanceObserver((list) => {
      window.lumenBenchmark.longTasks += list.getEntries().length;
    }).observe({ type: "longtask", buffered: true });
  });
  await page.route("**/api/codex/status", (route) =>
    route.fulfill({
      json: {
        installed: true,
        authenticated: true,
        message: "Test",
        version: "test",
      },
    }),
  );
  await page.route("**/api/codex/models", (route) =>
    route.fulfill({ json: { models: [], source: "test" } }),
  );
  const cdp = await context.newCDPSession(page);
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
  await cdp.send("Performance.enable");
  const started = performance.now();
  await page.goto(process.env.PLAYWRIGHT_BASE_URL || "http://127.0.0.1:3000");
  await page
    .getByRole("button", { name: "1페이지 번역", exact: true })
    .waitFor();
  await page.waitForFunction(
    () => !document.querySelector('[aria-label="1페이지 번역"]').disabled,
  );
  await page.locator('[data-page="1"] .textLayer').waitFor();
  const readyMs = Math.round(performance.now() - started);
  const sample = async () =>
    page.evaluate(() => {
      const canvases = [...document.querySelectorAll(".pdf-card canvas")];
      return {
        canvases: canvases.length,
        canvasMiB: Number(
          (
            canvases.reduce(
              (bytes, canvas) => bytes + canvas.width * canvas.height * 4,
              0,
            ) / 1048576
          ).toFixed(2),
        ),
        textSpans: document.querySelectorAll(".pdf-card .textLayer span")
          .length,
        ...window.lumenBenchmark,
      };
    });
  const initial = await sample();
  const navigateStarted = performance.now();
  for (const number of (pageCount === 15 ? [4, 7, 10, 13, 15] : [.2, .4, .6, .8, 1].map(ratio => Math.round(pageCount * ratio)))) {
    const input = page.getByRole("textbox", { name: "페이지 번호" });
    await input.fill(String(number));
    await input.press("Enter");
    await page.locator(`[data-page="${number}"] .textLayer`).waitFor();
    await page.waitForTimeout(150);
  }
  await page.waitForTimeout(800);
  const afterNavigation = await sample();
  const metrics = await cdp.send("Performance.getMetrics");
  const pick = (name) =>
    metrics.metrics.find((metric) => metric.name === name)?.value;
  console.log(
    JSON.stringify(
      {
        scenario:
          `2 logical cores / 2 GiB device hint / DPR 2 / 4x CPU slowdown / ${pageCount} pages / ${process.env.BENCHMARK_PAGES ? "synthetic" : "sample"}`,
        readyMs,
        navigateMs: Math.round(performance.now() - navigateStarted),
        initial,
        afterNavigation,
        taskSeconds: Number(pick("TaskDuration")?.toFixed(3)),
        jsHeapMiB: Number((pick("JSHeapUsedSize") / 1048576).toFixed(2)),
      },
      null,
      2,
    ),
  );
} finally {
  await browser.close();
}
