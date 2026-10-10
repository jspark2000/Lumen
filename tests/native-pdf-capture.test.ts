import assert from "node:assert/strict";
import test from "node:test";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { createNativePdfCapture, type NativePdfBridge } from "../src/lib/native-pdf-capture";

const image = "data:image/jpeg;base64,dGVzdA==";
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}
async function withBridge(bridge: NativePdfBridge | undefined, task: () => Promise<void>) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "window", { value: { lumenNativePdf: bridge }, configurable: true });
  try { await task(); }
  finally {
    if (previous) Object.defineProperty(globalThis, "window", previous);
    else Reflect.deleteProperty(globalThis, "window");
  }
}
const result = { image, width: 100, height: 100, elapsedMs: 1, scaled: false };

test("browser captures use PDF.js without registering a native PDF", async () => {
  await withBridge(undefined, async () => {
    assert.equal(createNativePdfCapture({} as PDFDocumentProxy), null);
  });
});

test("native captures register lazily once, reuse the document and release it once", async () => {
  let reads = 0, opens = 0, closes = 0;
  const requests: unknown[] = [];
  await withBridge({ version: 1, engine: "test",
    open: async () => { opens++; return "token"; },
    capture: async (token, request) => { assert.equal(token, "token"); requests.push(request); return result; },
    close: async () => { closes++; },
  }, async () => {
    const capture = createNativePdfCapture({ getData: async () => { reads++; return new Uint8Array([1]); } } as PDFDocumentProxy)!;
    assert.equal(opens, 0);
    assert.deepEqual(await Promise.all([capture.capture(1, 100, 200), capture.capture(2, 100, 200)]), [image, image]);
    assert.equal(reads, 1); assert.equal(opens, 1); assert.equal(requests.length, 2);
    capture.dispose(); capture.dispose();
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(closes, 1);
    await assert.rejects(capture.capture(1, 100, 200), { name: "AbortError" });
  });
});

test("a native failure falls back for the document and releases its helper", async () => {
  let calls = 0, closes = 0;
  await withBridge({ version: 1, engine: "test", open: async () => "token",
    capture: async () => { calls++; throw new Error("Unsupported PDF"); }, close: async () => { closes++; },
  }, async () => {
    const capture = createNativePdfCapture({ getData: async () => new Uint8Array([1]) } as PDFDocumentProxy)!;
    assert.equal(await capture.capture(1, 100, 200), null);
    assert.equal(await capture.capture(2, 100, 200), null);
    capture.dispose();
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(calls, 1); assert.equal(closes, 1);
  });
});

test("switching PDFs during native registration releases the eventual token without publishing an image", async () => {
  const registration = deferred<string>();
  const entered = deferred<void>();
  let closes = 0, calls = 0;
  await withBridge({ version: 1, engine: "test",
    open: async () => { entered.resolve(); return registration.promise; },
    capture: async () => { calls++; return result; }, close: async () => { closes++; },
  }, async () => {
    const capture = createNativePdfCapture({ getData: async () => new Uint8Array([1]) } as PDFDocumentProxy)!;
    const pending = capture.capture(1, 100, 200);
    await entered.promise;
    capture.dispose();
    registration.resolve("token");
    await assert.rejects(pending, { name: "AbortError" });
    assert.equal(closes, 1); assert.equal(calls, 0);
  });
});
