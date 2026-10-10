import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFile, writeFile, mkdtemp, readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import sharp from "sharp";
import { createCanvas } from "@napi-rs/canvas";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { projectRoot, requireAppleSilicon } from "./desktop-utils.mjs";

requireAppleSilicon();
const require = createRequire(import.meta.url);
const { installNativeCapture } = require("../desktop/native-capture.cjs");
const directory = await mkdtemp(join(tmpdir(), "lumen-native-test-"));
const handlers = new Map();
const manager = installNativeCapture({
  ipcMain: { handle: (channel, handler) => handlers.set(channel, handler) },
  binary: join(projectRoot, ".desktop/native/lumen-pdf-capture"), tempDirectory: directory,
});
const frame = { url: "http://127.0.0.1:43119/" };
const sender = { id: 1, mainFrame: frame };
const event = { sender, senderFrame: frame };
const invoke = (channel, ...args) => handlers.get(`lumen:pdf-${channel}`)(event, ...args);

// Asymmetric colored regions catch inverted crops, rotation, and nonzero boxes.
function geometryPDF() {
  const objects = ["<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Count 4 /Kids [3 0 R 4 0 R 5 0 R 6 0 R] >>"];
  for (const rotation of [0, 90, 180, 270]) objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 600] /CropBox [20 30 380 570] /Rotate ${rotation} /Contents 7 0 R /Resources << >> >>`);
  const drawing = "1 0 0 rg 40 420 100 120 re f\n0 0 1 rg 240 60 100 120 re f\n";
  objects.push(`<< /Length ${drawing.length} >>\nstream\n${drawing}endstream`);
  let pdf = "%PDF-1.4\n";
  const offsets = [0];
  objects.forEach((object, index) => { offsets.push(Buffer.byteLength(pdf)); pdf += `${index + 1} 0 obj\n${object}\nendobj\n`; });
  const xref = Buffer.byteLength(pdf);
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  pdf += offsets.slice(1).map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`).join("");
  return Buffer.from(pdf + `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`);
}

async function browserCapture(pdf, number, rect, dimensions) {
  const page = await pdf.getPage(number);
  const base = page.getViewport({ scale: 1 });
  const viewport = page.getViewport({ scale: dimensions ? dimensions.width / base.width : Math.min(2, 1600 / base.width) });
  const width = Math.ceil(viewport.width), height = Math.ceil(viewport.height);
  const canvas = createCanvas(rect ? Math.max(1, Math.round(rect.width * width)) : width,
    rect ? Math.max(1, Math.round(rect.height * height)) : height);
  await page.render({ canvas, viewport, transform: rect ? [1, 0, 0, 1, -rect.x * width, -rect.y * height] : undefined }).promise;
  return { jpeg: canvas.toBuffer("image/jpeg"), width, height };
}
const decode = (image) => Buffer.from(image.split(",")[1], "base64");
async function compare(native, browser) {
  const [a, b] = await Promise.all([
    sharp(decode(native.image)).removeAlpha().resize(160, 160).raw().toBuffer(),
    sharp(browser.jpeg).removeAlpha().resize(160, 160).raw().toBuffer(),
  ]);
  const difference = a.reduce((sum, value, i) => sum + Math.abs(value - b[i]), 0) / a.length;
  if (difference >= 8) {
    await writeFile("/tmp/lumen-native-compare.jpg", decode(native.image));
    await writeFile("/tmp/lumen-pdfjs-compare.jpg", browser.jpeg);
  }
  assert.ok(difference < 8, `Native/PDF.js image content differs (${difference.toFixed(2)})`);
}
const median = (values) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
const tasks = [];
try {
  assert.throws(() => handlers.get("lumen:pdf-open")({ sender, senderFrame: { url: "https://example.com" } }, new Uint8Array()), /sender rejected/);
  await assert.rejects(invoke("open", new Uint8Array([1, 2, 3, 4, 5])), /Invalid native PDF/);
  const bytes = geometryPDF();
  const task = getDocument({ data: new Uint8Array(bytes), useSystemFonts: true }); tasks.push(task);
  const pdf = await task.promise;
  const token = await invoke("open", new Uint8Array(bytes));
  for (const page of [1, 2, 3, 4]) {
    for (const rect of [undefined, { x: 0.1, y: 0.05, width: 0.5, height: 0.5 }, { x: 0.5, y: 0.5, width: 0.4, height: 0.4 }]) {
      const browser = await browserCapture(pdf, page, rect);
      const native = await invoke("capture", token, { page, width: browser.width, height: browser.height, ...(rect ? { rect } : {}) });
      const image = await sharp(decode(native.image)).metadata();
      assert.equal(image.width, rect ? Math.round(rect.width * browser.width) : browser.width);
      assert.equal(image.height, rect ? Math.round(rect.height * browser.height) : browser.height);
      await compare(native, browser);
    }
  }
  const scaled = await invoke("capture", token, { page: 1, width: 2400, height: 3600 });
  assert.equal(scaled.scaled, true);
  assert.ok(scaled.width * scaled.height <= 2_000_000);
  await compare(scaled, await browserCapture(pdf, 1, undefined, { width: 2400 }));
  await assert.rejects(invoke("capture", token, { page: 99, width: 100, height: 100 }));
  assert.throws(() => invoke("capture", token, { page: 1, width: 100, height: 100, rect: { x: -1, y: 0, width: 1, height: 1 } }), /Invalid PDF crop/);
  assert.throws(() => handlers.get("lumen:pdf-capture")({ sender: { id: 2, mainFrame: frame }, senderFrame: frame }, token, { page: 1, width: 100, height: 100 }), /session unavailable/);
  await invoke("close", token);
  assert.deepEqual(await readdir(directory), []);
  const unavailableHandlers = new Map();
  const unavailable = installNativeCapture({
    ipcMain: { handle: (channel, handler) => unavailableHandlers.set(channel, handler) },
    binary: join(directory, "missing-helper"), tempDirectory: directory,
  });
  await assert.rejects(unavailableHandlers.get("lumen:pdf-open")(event, new Uint8Array(bytes)));
  await unavailable.shutdown();
  assert.deepEqual(await readdir(directory), []);

  const paperBytes = new Uint8Array(await readFile(join(projectRoot, "public/attention-is-all-you-need.pdf")));
  const paperTask = getDocument({ data: paperBytes.slice(), useSystemFonts: true }); tasks.push(paperTask);
  const paper = await paperTask.promise;
  const paperToken = await invoke("open", paperBytes);
  const measurements = [];
  for (const page of [1, 3, 6]) {
    const browser = await browserCapture(paper, page);
    const request = { page, width: browser.width, height: browser.height };
    await compare(await invoke("capture", paperToken, request), browser);
    const nativeMs = [], pdfjsMs = [];
    for (let i = 0; i < 5; i++) {
      let start = performance.now(); await invoke("capture", paperToken, request); nativeMs.push(performance.now() - start);
      start = performance.now(); await browserCapture(paper, page); pdfjsMs.push(performance.now() - start);
    }
    measurements.push({ page, nativeMedianMs: Math.round(median(nativeMs)), pdfjsMedianMs: Math.round(median(pdfjsMs)) });
  }
  await manager.shutdown();
  assert.deepEqual(await readdir(directory), []);
  console.log("Native verification passed: rotated/cropped PDFs, vImage scaling, pixel limits, image parity, IPC validation, ownership, and helper/file cleanup.");
  console.log(JSON.stringify({ scenario: "Warm captures, five runs per page; Swift stdio bridge vs PDF.js + Node canvas, excluding PDF registration/renderer IPC", measurements }, null, 2));
} finally {
  await manager.shutdown();
  await Promise.all(tasks.map((task) => task.destroy()));
  await rm(directory, { recursive: true, force: true });
}
