import assert from "node:assert/strict";
import { access, cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import sharp from "sharp";
import { _electron, expect } from "@playwright/test";
import { projectRoot, requireAppleSilicon } from "./desktop-utils.mjs";

requireAppleSilicon();
const sourceBundle = join(projectRoot, "dist/mac-arm64/Lumen.app");
await access(sourceBundle);
const directory = await mkdtemp(join(tmpdir(), "lumen-desktop-test-"));
// Launch outside the repository so missing dependencies cannot fall back to it.
const bundle = join(directory, "Lumen.app");
await cp(sourceBundle, bundle, { recursive: true, verbatimSymlinks: true });
const executablePath = join(bundle, "Contents/MacOS/Lumen");
const profile = join(directory, "profile");
const binary = join(directory, "codex-test");
const quote = (value) => `'${value.replaceAll("'", "'\\''")}'`;
// Test the real server/CLI transport without contacting a model provider.
await writeFile(binary, `#!/bin/sh
case "$1" in
  --version) printf 'codex desktop-test\\n'; exit 0 ;;
  login) printf 'Logged in (test fixture)\\n'; exit 0 ;;
esac
exec ${quote(process.execPath)} ${quote(join(projectRoot, "tests/fixtures/codex-cli.mjs"))} "$@"
`, { mode: 0o700 });

const origin = "http://127.0.0.1:43119";
let application;
let pendingRequest;
const pageErrors = [];
async function launch() {
  const env = { ...process.env, PATH: "/usr/bin:/bin:/usr/sbin:/sbin", CODEX_BIN: binary };
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.NODE_OPTIONS;
  application = await _electron.launch({
    executablePath,
    args: [`--user-data-dir=${profile}`],
    cwd: directory,
    env,
    timeout: 30000,
  });
  const page = await application.firstWindow({ timeout: 30000 });
  page.on("pageerror", (error) => pageErrors.push(error.message));
  await page.waitForURL(origin + "/");
  await page.addInitScript(() => {
    window.lumenAnalysisWorkers = [];
    window.lumenCanvasReadHints = [];
    window.lumenCanvasContexts = [];
    const getContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (type, options) {
      if (type === "2d" && typeof options?.willReadFrequently === "boolean") {
        window.lumenCanvasReadHints.push(options.willReadFrequently);
        window.lumenCanvasContexts.push({ canvas: this, hint: options.willReadFrequently });
      }
      return getContext.call(this, type, options);
    };
    const NativeWorker = window.Worker;
    window.Worker = class extends NativeWorker {
      constructor(url, options) {
        super(url, options);
        if (options?.name !== "lumen-pdf-analysis") return;
        this.probe = { tasks: [], pages: 0, figures: 0, terminated: false };
        window.lumenAnalysisWorkers.push(this.probe);
        this.addEventListener("message", ({ data }) => {
          if (!data.result?.pages) return;
          this.probe.pages = data.result.pages.length;
          this.probe.figures = data.result.pages.flatMap((item) => item.figures).length;
        });
      }
      postMessage(message, transfer) {
        this.probe?.tasks.push(message.type);
        super.postMessage(message, transfer);
      }
      terminate() {
        if (this.probe) this.probe.terminated = true;
        super.terminate();
      }
    };
  });
  await page.reload();
  return page;
}

async function serverHasStopped() {
  try { await fetch(origin, { signal: AbortSignal.timeout(500) }); return false; }
  catch { return true; }
}

function isAlive(pid) {
  try { process.kill(pid, 0); return true; } catch { return false; }
}

async function nativeChild() {
  const { stdout } = await promisify(execFile)("/bin/ps", ["-axo", "pid=,ppid=,command="]);
  const parent = application.process().pid;
  for (const line of stdout.split("\n")) {
    const match = /^\s*(\d+)\s+(\d+)\s+.*\/lumen-pdf-capture\s+(.+)$/.exec(line);
    if (match && Number(match[2]) === parent) return { pid: Number(match[1]), file: match[3] };
  }
  return null;
}

async function nativeHasStopped(child) {
  if (isAlive(child.pid)) return false;
  try { await access(child.file); return false; } catch { return true; }
}

async function expectTheme(page, theme) {
  const color = theme === "dark" ? "rgb(40, 40, 40)" : "rgb(255, 255, 255)";
  await expect(page.locator(".desktop-titlebar")).toHaveCSS("background-color", color);
  await expect(page.locator(".topbar")).toHaveCSS("background-color", color);
  await expect(page.locator(".desktop-titlebar")).toHaveCSS("-webkit-app-region", "drag");
  await expect.poll(() => application.evaluate(({ nativeTheme, BrowserWindow }) => ({
    theme: nativeTheme.themeSource,
    dark: nativeTheme.shouldUseDarkColors,
    background: BrowserWindow.getAllWindows()[0].getBackgroundColor().toLowerCase(),
  }))).toEqual({ theme, dark: theme === "dark", background: theme === "dark" ? "#282828" : "#ffffff" });
  const bounds = await page.evaluate(() => ({
    bar: document.querySelector(".desktop-titlebar").getBoundingClientRect().toJSON(),
    reader: document.querySelector(".reader-app").getBoundingClientRect().toJSON(),
    height: innerHeight,
  }));
  assert.equal(bounds.bar.height, 28);
  assert.equal(bounds.reader.top, bounds.bar.bottom);
  assert.equal(bounds.reader.bottom, bounds.height, "Desktop chrome must not clip the reader");
}

try {
  let page = await launch();
  const runtime = await application.evaluate(() => ({ arch: process.arch, node: process.versions.node }));
  assert.equal(runtime.arch, "arm64");
  await expect(page.getByRole("button", { name: "1페이지 번역", exact: true })).toBeEnabled({ timeout: 30000 });
  await expect(page.locator('[data-page="1"] .textLayer')).toBeVisible();
  await expectTheme(page, "light");
  await page.getByRole("button", { name: "다크 모드", exact: true }).click();
  await expectTheme(page, "dark");
  await page.getByRole("button", { name: "라이트 모드", exact: true }).click();
  await expectTheme(page, "light");
  const [analysis] = await page.evaluate(() => window.lumenAnalysisWorkers);
  assert.equal(analysis.pages, 15);
  assert.equal(analysis.figures, 9);
  assert.equal(analysis.tasks.filter((type) => type === "page").length, 15);
  assert.ok(analysis.tasks.includes("visuals"));
  assert.equal(analysis.tasks.at(-1), "finish");
  assert.equal(analysis.terminated, true);
  const openSettings = async () => {
    await application.evaluate(({ Menu }) => {
      const item = Menu.getApplicationMenu()?.getMenuItemById("lumen-settings");
      if (!item) throw new Error("The macOS Settings menu is missing");
      item.click();
    });
    await expect(page.getByRole("dialog", { name: "리더 설정", exact: true })).toBeVisible();
  };
  const hardwareSwitch = page.getByRole("switch", { name: "PDF 하드웨어 가속", exact: true });
  const pageInput = page.getByRole("textbox", { name: "페이지 번호", exact: true });
  await pageInput.fill("4");
  await pageInput.press("Enter");
  await expect(page.locator('[data-page="4"] .textLayer')).toBeVisible();
  await expect(page.locator('[data-page="4"] .textLayer')).toBeInViewport();
  await page.getByRole("button", { name: "확대", exact: true }).click();
  await expect(page.getByRole("button", { name: "110%", exact: true })).toBeVisible();
  await openSettings();
  const fastMode = page.getByRole("checkbox", { name: "Fast mode 사용" });
  await expect(fastMode).not.toBeChecked();
  await fastMode.check();
  const provider = page.getByLabel("AI 제공자", { exact: true });
  await page.route("**/api/agy/status", route => route.fulfill({ json: { installed: true, authenticated: true } }));
  await page.route("**/api/agy/models", route => route.fulfill({ json: { models: [] } }));
  await provider.selectOption("agy");
  await expect(fastMode).toHaveCount(0);
  await provider.selectOption("codex");
  await expect(fastMode).toBeChecked();
  await fastMode.uncheck();
  await expect(hardwareSwitch).toHaveAttribute("aria-checked", "false");
  await expect(hardwareSwitch).toHaveText("OFF");
  for (const enabled of [true, false, true]) {
    await page.evaluate(() => { window.lumenCanvasReadHints = []; window.lumenCanvasContexts = []; });
    await hardwareSwitch.click();
    await expect(hardwareSwitch).toHaveAttribute("aria-checked", String(enabled));
    await page.getByRole("button", { name: "설정 저장", exact: true }).click();
    await expect.poll(() => page.evaluate(() => window.lumenCanvasReadHints.length)).toBeGreaterThan(0);
    await expect(page.getByRole("button", { name: "4페이지 번역", exact: true })).toBeEnabled({ timeout: 30000 });
    // A previous viewer can finish a cancelled render after the setting changes.
    // Check the replacement page's connected canvas, excluding detached canvases.
    const currentHints = () => page.evaluate(() => window.lumenCanvasContexts
      .filter(({ canvas }) => canvas.isConnected && canvas.closest('[data-page="4"]'))
      .map(({ hint }) => hint));
    await expect.poll(async () => (await currentHints()).length).toBeGreaterThan(0);
    assert.ok((await currentHints()).every(hint => hint === !enabled),
      "The current PDF canvas must follow the acceleration setting");
    await expect(pageInput).toHaveValue("4");
    await expect(page.locator('[data-page="4"] .textLayer')).toBeVisible();
    await expect(page.locator('[data-page="4"] .textLayer')).toBeInViewport();
    await expect(page.getByRole("button", { name: "110%", exact: true })).toBeVisible();
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem("lumen-preferences")).pdfHardwareAcceleration), enabled);
    await openSettings();
  }
  await page.screenshot({ path: join(projectRoot, "test-results/desktop-hardware-acceleration.png") });
  await page.getByRole("button", { name: "설정 저장", exact: true }).click();
  await expect(page.locator('[data-page="4"] .textLayer')).toBeVisible();
  await page.getByRole("button", { name: "110%", exact: true }).click();
  await pageInput.fill("1");
  await pageInput.press("Enter");
  await expect(page.locator('[data-page="1"] .textLayer')).toBeVisible();
  console.log("Verified PDF acceleration defaults OFF, applies ON/OFF immediately, preserves page/zoom, and persists.");
  assert.deepEqual(await page.evaluate(() => [typeof require, typeof process]), ["undefined", "undefined"]);
  assert.deepEqual(await page.evaluate(() => Object.keys(window.lumenNativePdf).sort()), ["capture", "close", "engine", "open", "version"]);
  const status = await (await fetch(`${origin}/api/codex/status`)).json();
  assert.equal(status.installed, true);
  assert.equal(status.authenticated, true);
  assert.equal(status.version, "codex desktop-test");
  const rejected = await fetch(`${origin}/api/codex/status`, { headers: { Origin: "https://example.com" } });
  assert.equal(rejected.status, 403);

  await page.getByRole("textbox", { name: "논문에 질문", exact: true }).fill("__stream__");
  await page.getByRole("button", { name: "질문 보내기", exact: true }).click();
  await expect(page.locator(".message.assistant").last()).toContainText("두 번째 문장입니다.");
  await expect(page.locator(".message.assistant").last()).toHaveAttribute("aria-busy", "false");

  await openSettings();
  await page.getByRole("button", { name: "프롬프트 설정", exact: true }).click();
  const promptDialog = page.getByRole("dialog", { name: "프롬프트 설정", exact: true });
  await expect(promptDialog.getByRole("textbox")).toHaveValue(/연구 도우미 Lumen/);
  await promptDialog.getByRole("button", { name: "페이지 번역", exact: true }).click();
  await promptDialog.getByRole("textbox").fill("데스크톱 사용자 번역 지침");
  await promptDialog.getByRole("button", { name: "프롬프트 저장", exact: true }).click();

  const captures = [];
  const mockCaptureAI = async (route) => {
    const payload = route.request().postDataJSON();
    captures.push(payload);
    await route.fulfill({ contentType: "application/x-ndjson",
      body: JSON.stringify({ type: "answer", text: "네이티브 이미지 검증 완료" }) + "\n" + JSON.stringify({ type: "done" }) + "\n" });
  };
  await page.route("**/api/codex", mockCaptureAI);
  await page.getByRole("button", { name: "1페이지 번역", exact: true }).click();
  await expect(page.locator('[data-translation-page="1"]')).toContainText("네이티브 이미지 검증 완료");
  assert.deepEqual(captures[0].prompt, { profile: "translate", task: "데스크톱 사용자 번역 지침" });
  await openSettings();
  await page.getByRole("button", { name: "프롬프트 설정", exact: true }).click();
  await promptDialog.getByRole("button", { name: /페이지 번역/ }).click();
  await expect(promptDialog.getByRole("textbox")).toHaveValue("데스크톱 사용자 번역 지침");
  await promptDialog.getByRole("button", { name: "전체 기본값 복원", exact: true }).click();
  await promptDialog.getByRole("button", { name: "프롬프트 저장", exact: true }).click();
  console.log("Verified packaged prompt editing, persistence, per-feature request routing, and reset.");
  const fullImage = await sharp(Buffer.from(captures[0].image.split(",")[1], "base64")).metadata();
  assert.equal(fullImage.width, 1224); assert.equal(fullImage.height, 1584);
  const firstNative = await nativeChild();
  assert.ok(firstNative, "UI captures must actually start the bundled Swift helper");
  await page.getByRole("button", { name: /그림·표/ }).click();
  await page.locator(".figure-index-card").filter({ hasText: "Figure 1" }).getByRole("button", { name: "설명 보기" }).click();
  await expect(page.locator(".explanation-answer")).toContainText("네이티브 이미지 검증 완료");
  const figureImage = await sharp(Buffer.from(captures.at(-1).image.split(",")[1], "base64")).metadata();
  assert.ok(figureImage.width > 100 && figureImage.width < fullImage.width);
  assert.ok(figureImage.height > 100 && figureImage.height < fullImage.height);
  assert.equal((await nativeChild()).pid, firstNative.pid, "Reuse one native PDF process for successive captures");
  await page.getByRole("button", { name: "모달 닫기" }).click();

  const leftTabs = page.locator(".left-tabs");
  await expect(leftTabs.getByRole("button")).toHaveCount(3);
  await leftTabs.getByRole("button", { name: /^수식/ }).click();
  await expect(page.locator(".equation-index-card")).toHaveCount(5);
  const equationCard = page.locator('[data-equation="4-equation-1"]');
  await equationCard.getByRole("button").first().click();
  await expect(page.getByRole("textbox", { name: "페이지 번호", exact: true })).toHaveValue("4");
  await equationCard.getByRole("button", { name: "수식 (1) 설명 보기", exact: true }).click();
  const equationDialog = page.getByRole("dialog", { name: "수식 (1) 설명", exact: true });
  await expect(equationDialog).toHaveClass(/floating-dialog/);
  await expect(equationDialog.locator(".explanation-answer")).toContainText("네이티브 이미지 검증 완료");
  const equationPayload = captures.at(-1);
  assert.equal(equationPayload.prompt.profile, "equation");
  assert.equal(equationPayload.page, 4);
  assert.ok(equationPayload.pageText.includes("dot-product"));
  const equationBytes = Buffer.from(equationPayload.image.split(",")[1], "base64");
  const equationImage = await sharp(equationBytes).metadata();
  assert.ok(Math.abs(equationImage.width - 588) <= 2 && Math.abs(equationImage.height - 70) <= 2,
    `Native equation crop must isolate the formula: ${equationImage.width}x${equationImage.height}`);
  assert.equal((await nativeChild()).pid, firstNative.pid);
  await writeFile(join(projectRoot, "test-results/desktop-equation.jpg"), equationBytes);
  await page.screenshot({ path: join(projectRoot, "test-results/desktop-equation.png") });
  await equationDialog.getByRole("button", { name: "모달 닫기", exact: true }).click();
  console.log(`Verified separate equation tab, floating explanation, and native ${equationImage.width}x${equationImage.height} formula crop.`);

  const widthHandle = page.getByRole("separator", { name: "오른쪽 사이드바 너비 조절" });
  const assistantPanel = page.getByRole("complementary", { name: "AI 도우미" });
  if (!(await assistantPanel.isVisible()))
    await page.getByRole("button", { name: "AI 패널 토글", exact: true }).click();
  const panelWidth = async () => Math.round((await assistantPanel.boundingBox()).width);
  const initialPanelWidth = await panelWidth();
  const grip = await widthHandle.boundingBox();
  await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
  await page.mouse.down();
  await page.mouse.move(grip.x + grip.width / 2 - 120, grip.y + grip.height / 2, { steps: 8 });
  await page.mouse.up();
  await expect.poll(panelWidth).toBe(initialPanelWidth + 120);
  await page.getByRole("button", { name: "AI 패널 닫기", exact: true }).click();
  await page.getByRole("button", { name: "AI 패널 토글", exact: true }).click();
  await expect.poll(panelWidth).toBe(initialPanelWidth + 120);
  await widthHandle.dblclick();
  await expect.poll(panelWidth).toBe(initialPanelWidth);
  console.log("Verified packaged sidebar drag, persisted width on reopen, and reset.");

  // Optional locally supplied PDFs: keep licensed papers out of the repository
  // and use the same mocked AI route, so verification never uploads their data.
  // JSON: [{ path, name, figures: [{ label, width, height }],
  //          equations?: [{ id, label, page, width, height }] }], dimensions at 2x.
  if (process.env.LUMEN_VISUAL_FIXTURES) {
    const fixtures = JSON.parse(await readFile(process.env.LUMEN_VISUAL_FIXTURES, "utf8"));
    const output = join(projectRoot, "test-results/desktop-visuals");
    await mkdir(output, { recursive: true });
    for (const [index, fixture] of fixtures.entries()) {
      await page.getByLabel("PDF 파일 선택", { exact: true }).setInputFiles({
        name: fixture.name, mimeType: "application/pdf", buffer: await readFile(fixture.path),
      });
      await expect(page.locator(".sidebar-paper p")).toHaveText(fixture.name);
      await expect(page.getByRole("button", { name: "1페이지 번역", exact: true })).toBeEnabled();
      await page.getByRole("button", { name: /그림·표/ }).click();
      for (const expected of fixture.figures) {
        const count = captures.length;
        const card = page.locator(".figure-index-card").filter({ has: page.getByText(expected.label, { exact: true }) });
        await card.getByRole("button", { name: "설명 보기" }).click();
        await expect(page.locator(".explanation-answer")).toContainText("네이티브 이미지 검증 완료");
        assert.equal(captures.length, count + 1);
        const bytes = Buffer.from(captures.at(-1).image.split(",")[1], "base64");
        const actual = await sharp(bytes).metadata();
        assert.ok(Math.abs(actual.width - expected.width) <= 2 && Math.abs(actual.height - expected.height) <= 2,
          `${fixture.name} ${expected.label}: ${actual.width}x${actual.height}, expected ${expected.width}x${expected.height}`);
        await writeFile(join(output, `${index}-${expected.label.replaceAll(/[^a-z0-9-]/gi, "-")}.jpg`), bytes);
        console.log(`Verified native crop: ${fixture.name} ${expected.label} ${actual.width}x${actual.height}`);
        await page.getByRole("button", { name: "모달 닫기" }).click();
      }
      if (fixture.equations?.length) {
        await leftTabs.getByRole("button", { name: /^수식/ }).click();
        for (const expected of fixture.equations) {
          const count = captures.length;
          const card = page.locator(`[data-equation="${expected.id}"]`);
          await card.getByRole("button", { name: `${expected.label} 설명 보기`, exact: true }).click();
          await expect(page.locator(".explanation-answer")).toContainText("네이티브 이미지 검증 완료");
          assert.equal(captures.length, count + 1);
          assert.equal(captures.at(-1).prompt.profile, "equation");
          assert.equal(captures.at(-1).page, expected.page);
          const bytes = Buffer.from(captures.at(-1).image.split(",")[1], "base64");
          const actual = await sharp(bytes).metadata();
          assert.ok(Math.abs(actual.width - expected.width) <= 2 && Math.abs(actual.height - expected.height) <= 2,
            `${fixture.name} ${expected.label}: ${actual.width}x${actual.height}, expected ${expected.width}x${expected.height}`);
          await writeFile(join(output, `${index}-${expected.id}.jpg`), bytes);
          console.log(`Verified native equation crop: ${fixture.name} ${expected.label} ${actual.width}x${actual.height}`);
          await page.getByRole("button", { name: "모달 닫기" }).click();
        }
      }
    }
  }

  await page.getByLabel("PDF 파일 선택", { exact: true }).setInputFiles({
    name: "desktop-smoke.pdf",
    mimeType: "application/pdf",
    buffer: await readFile(join(projectRoot, "public/attention-is-all-you-need.pdf")),
  });
  await expect(page.locator(".sidebar-paper p")).toHaveText("desktop-smoke.pdf");
  await expect(page.locator(".paper-page-count")).toHaveText("15페이지");
  await expect(page.locator('[data-page="1"] canvas')).toBeVisible();
  await expect(page.getByRole("button", { name: "1페이지 번역", exact: true })).toBeEnabled();
  await expect.poll(() => nativeHasStopped(firstNative), { timeout: 10000 }).toBe(true);
  await page.getByRole("button", { name: "1페이지 번역", exact: true }).click();
  await expect(page.locator('[data-translation-page="1"]')).toContainText("네이티브 이미지 검증 완료");
  const finalNative = await nativeChild();
  assert.ok(finalNative);
  await page.unroute("**/api/codex", mockCaptureAI);
  await page.evaluate(() => localStorage.setItem("lumen-desktop-verification", "persisted"));
  await mkdir(join(projectRoot, "test-results"), { recursive: true });
  await page.screenshot({ path: join(projectRoot, "test-results/desktop-smoke.png") });
  await page.getByRole("button", { name: "다크 모드", exact: true }).click();
  await expectTheme(page, "dark");
  await page.screenshot({ path: join(projectRoot, "test-results/desktop-smoke-dark.png") });

  pendingRequest = await page.evaluate(async () => {
    const response = await fetch("/api/codex", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mode: "chat", title: "Test", page: 1, pageText: "Test", context: "Test", question: "__hold__" }),
    });
    const reader = response.body.getReader();
    globalThis.lumenPendingReader = reader;
    let text = "";
    while (!text.includes('"type":"delta"')) text += new TextDecoder().decode((await reader.read()).value);
    const delta = text.split("\n").filter(Boolean).map((line) => JSON.parse(line)).find((event) => event.type === "delta");
    return JSON.parse(delta.text.slice(0, delta.text.indexOf(',"hasQuestion"')) + "}");
  });
  assert.ok(Number.isInteger(pendingRequest.pid));
  await application.close();
  application = undefined;
  await expect.poll(serverHasStopped, { timeout: 10000 }).toBe(true);
  await expect.poll(() => nativeHasStopped(finalNative), { timeout: 10000 }).toBe(true);
  await expect.poll(() => isAlive(pendingRequest.pid), { timeout: 10000 }).toBe(false);
  await expect.poll(async () => {
    try { await access(pendingRequest.cwd); return false; } catch { return true; }
  }).toBe(true);

  page = await launch();
  await expect(page.locator(".sidebar-paper p")).toHaveText("desktop-smoke.pdf", { timeout: 30000 });
  await expect(page.locator('[data-page="1"] canvas')).toBeVisible();
  await expectTheme(page, "dark");
  await page.getByRole("button", { name: "라이트 모드", exact: true }).click();
  await expectTheme(page, "light");
  assert.equal(await page.evaluate(() => localStorage.getItem("lumen-desktop-verification")), "persisted");
  await openSettings();
  await expect(page.getByRole("switch", { name: "PDF 하드웨어 가속", exact: true })).toHaveAttribute("aria-checked", "true");
  await expect.poll(() => page.evaluate(() => window.lumenCanvasReadHints.includes(false))).toBe(true);
  await page.getByRole("button", { name: "설정 저장", exact: true }).click();
  console.log("Verified PDF acceleration remains ON after app restart and affects actual rendering.");
  await page.getByRole("button", { name: "내 라이브러리", exact: true }).click();
  await expect(page.locator(".library-paper").filter({ hasText: "desktop-smoke" })).toBeVisible();
  assert.equal((await fetch(`${origin}/api/zotero/collections?library=invalid`)).status, 400);
  assert.equal((await fetch(`${origin}/api/zotero/items?collection=invalid`)).status, 400);
  const collectionRequests = [];
  await page.route("**/api/zotero/**", async (route) => {
    assert.equal(route.request().method(), "GET");
    const url = new URL(route.request().url());
    if (url.pathname.endsWith("/libraries")) {
      await route.fulfill({ json: { libraries: [{ id: "user", name: "내 라이브러리" }], serverId: "desktop-test" } });
    } else if (url.pathname.endsWith("/collections")) {
      await route.fulfill({ json: { collections: [
        { key: "COLL0001", name: "AI", parentKey: null },
        { key: "COLL0002", name: "Transformers", parentKey: "COLL0001" },
      ], serverId: "desktop-test" } });
    } else {
      assert.ok(url.pathname.endsWith("/items"), "Browsing collections must only request metadata");
      const collection = url.searchParams.get("collection");
      collectionRequests.push(collection);
      await route.fulfill({ json: {
        items: [{ key: "PDF00001", library: "user", serverId: "desktop-test", title: collection ? "Transformer Collection Paper" : "All Library Paper", name: "paper.pdf" }],
        start: 0, nextStart: null, serverId: "desktop-test",
      } });
    }
  });
  await page.getByRole("tab", { name: "Zotero", exact: true }).click();
  await expect(page.locator(".zotero-paper")).toHaveText("All Library Paper");
  const collections = page.getByRole("navigation", { name: "Zotero 컬렉션", exact: true });
  await expect(collections.getByRole("button", { name: "Transformers", exact: true })).toHaveAttribute("data-depth", "1");
  await collections.getByRole("button", { name: "Transformers", exact: true }).click();
  await expect(page.locator(".zotero-paper")).toHaveText("Transformer Collection Paper");
  assert.deepEqual(collectionRequests, [null, "COLL0002"]);
  await page.screenshot({ path: join(projectRoot, "test-results/desktop-zotero-collections.png") });
  await application.close();
  application = undefined;
  await expect.poll(serverHasStopped, { timeout: 10000 }).toBe(true);
  assert.deepEqual(pageErrors, []);
  console.log(`Desktop smoke passed: arm64 Electron (Node ${runtime.node}), matching title bar/native light and dark themes, Zotero collection browsing/filtering, PDF rendering/analysis worker, Swift/vImage UI captures and lifecycle, real CLI streaming, API origin checks, renderer isolation, IndexedDB/localStorage restoration, and server/Codex shutdown.`);
} finally {
  if (application) await application.close().catch(() => {});
  await rm(directory, { recursive: true, force: true });
}
