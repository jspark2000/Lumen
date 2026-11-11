// Synthetic NDJSON stream: no provider calls or model quota. Run against a production server.
import { chromium } from "@playwright/test";
const browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_CHANNEL ? { channel: process.env.PLAYWRIGHT_CHANNEL } : {}) });
try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 2 });
  const page = await context.newPage();
  await page.addInitScript(({ history }) => {
    Object.defineProperty(navigator, "hardwareConcurrency", { get: () => 2 });
    Object.defineProperty(navigator, "deviceMemory", { get: () => 2 });
    if (history) localStorage.setItem("lumen-session:demo-attention", JSON.stringify({
      messages: Array.from({ length: history }, (_, i) => ({ id: String(i), role: i % 2 ? "assistant" : "user", text: "이전 대화입니다. ".repeat(30), page: 1 })),
    }));
    window.probe = { longTasks: [], frames: [], scrolls: 0, done: false };
    new PerformanceObserver(list => window.probe.longTasks.push(...list.getEntries().map(e => e.duration)))
      .observe({ type: "longtask", buffered: true });
    let previous = performance.now();
    function frame(now) { window.probe.frames.push(now - previous); previous = now; requestAnimationFrame(frame); }
    requestAnimationFrame(frame);
    const originalScroll = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = function (...args) { window.probe.scrolls++; return originalScroll.apply(this, args); };
    const originalFetch = window.fetch.bind(window);
    window.fetch = async (...args) => {
      if (String(args[0]) !== "/api/codex") return originalFetch(...args);
      const encoder = new TextEncoder();
      let timer;
      return new Response(new ReadableStream({ start(controller) {
        let count = 0;
        timer = setInterval(() => {
          controller.enqueue(encoder.encode(JSON.stringify({ type: "delta", text: `### 결과 ${count + 1}\n\n이 모델은 attention으로 문맥을 이해하고, 실험 결과를 비교합니다. 충분한 근거를 통해 결론을 설명합니다.\n\n$$\\mathrm{Attention}(Q,K,V)=\\mathrm{softmax}(QK^T/\\sqrt{d_k})V$$\n\n` }) + "\n"));
          if (++count === 100) { clearInterval(timer); controller.enqueue(encoder.encode('{"type":"done"}\n')); controller.close(); window.probe.done = true; }
        }, 35);
      }, cancel() { clearInterval(timer); } }), { headers: { "Content-Type": "application/x-ndjson" } });
    };
  }, { history: Number(process.env.BENCHMARK_HISTORY || 0) });
  await page.route("**/api/codex/status", r => r.fulfill({ json: { installed: true, authenticated: true, message: "Test" } }));
  await page.route("**/api/codex/models", r => r.fulfill({ json: { models: [], source: "test" } }));
  const cdp = await context.newCDPSession(page);
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
  await page.goto(process.env.PLAYWRIGHT_BASE_URL || "http://127.0.0.1:3000");
  await page.waitForFunction(() => { const el = document.querySelector('[aria-label="1페이지 번역"]'); return el && !el.disabled; });
  await page.waitForTimeout(1000);
  const translation = process.env.BENCHMARK_MODE === "translation";
  if (!translation) await page.getByRole("textbox", { name: "논문에 질문", exact: true }).fill("논문의 결과를 자세히 설명해 줘");
  await page.evaluate(() => { window.probe.longTasks = []; window.probe.frames = []; window.probe.scrolls = 0; window.probe.started = performance.now(); });
  await page.getByRole("button", { name: translation ? "1페이지 번역" : "질문 보내기", exact: true }).click();
  await page.waitForFunction(() => window.probe.done, {}, { timeout: 60000 });
  await page.getByRole("button", { name: translation ? "1페이지 번역 복사" : "질문 보내기", exact: true }).waitFor();
  await page.waitForTimeout(200);
  const result = await page.evaluate(() => {
    const p = window.probe, frames = p.frames.sort((a, b) => a - b);
    return { elapsedMs: Math.round(performance.now() - p.started), longTasks: p.longTasks.length,
      longTaskMs: Math.round(p.longTasks.reduce((a, b) => a + b, 0)), maxLongTaskMs: Math.round(Math.max(0, ...p.longTasks)),
      frameIntervalP95Ms: Math.round(frames[Math.floor(frames.length * .95)]), scrollIntoViewCalls: p.scrolls };
  });
  console.log(JSON.stringify({ mode: translation ? "translation" : "chat", history: Number(process.env.BENCHMARK_HISTORY || 0),
    scenario: "100 math-bearing markdown chunks / 35ms schedule / CPU 4x / no real LLM", ...result }, null, 2));
} finally { await browser.close(); }
