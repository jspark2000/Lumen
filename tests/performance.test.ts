import { test } from "node:test";
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import type { PDFDocumentProxy, PDFPageProxy } from "pdfjs-dist";
import {
  canvasPixelRatio,
  pageAtScroll,
  readerPerformancePolicy,
  residentPdfPages,
} from "../src/lib/performance";
import { buildContext, extractPaper } from "../src/lib/pdf-data";
import type { PaperData } from "../src/lib/types";

const sortedResident = (current: number, count: number, visible?: number[]) =>
  [...residentPdfPages(current, count, visible)].sort((a, b) => a - b);

test("PDF preloading keeps exactly two neighbors within the document boundaries", () => {
  assert.deepEqual(sortedResident(1, 15), [1, 2, 3]);
  assert.deepEqual(sortedResident(2, 15), [1, 2, 3, 4]);
  assert.deepEqual(sortedResident(7, 15), [5, 6, 7, 8, 9]);
  assert.deepEqual(sortedResident(14, 15), [12, 13, 14, 15]);
  assert.deepEqual(sortedResident(15, 15), [13, 14, 15]);
  assert.deepEqual(sortedResident(1, 1), [1]);
  assert.deepEqual(sortedResident(5500, 10000), [5498, 5499, 5500, 5501, 5502]);
});

test("PDF preloading also keeps visible pages at small zoom and ignores stale page IDs", () => {
  assert.deepEqual(
    sortedResident(7, 15, [5, 6, 7, 8, 9, 10]),
    [5, 6, 7, 8, 9, 10],
  );
  assert.deepEqual(
    sortedResident(7, 15, [-1, 0, 1.5, NaN, 16, 30]),
    [5, 6, 7, 8, 9],
  );
  assert.deepEqual(sortedResident(7, 15, [7, 7, 8]), [5, 6, 7, 8, 9]);
});

test("PDF preloading handles unloaded documents and clamps restored page numbers", () => {
  assert.deepEqual(sortedResident(1, 0, [1, 2]), []);
  assert.deepEqual(sortedResident(1, -1), []);
  assert.deepEqual(sortedResident(1, Infinity), []);
  assert.deepEqual(sortedResident(0, 15), [1, 2, 3]);
  assert.deepEqual(sortedResident(90, 15), [13, 14, 15]);
  assert.deepEqual(sortedResident(NaN, 15), [1, 2, 3]);
});

test("low-power policy caps raster resolution, parallel analysis, and update frequency", () => {
  for (const hints of [{ cores: 2 }, { memory: 4 }, { cores: 4, memory: 8 }]) {
    const policy = readerPerformancePolicy({ ...hints, pixelRatio: 3 });
    assert.equal(policy.lowPower, true);
    assert.equal(policy.pixelRatio, 1.5);
    assert.equal(policy.analysisConcurrency, 1);
    assert.equal(policy.streamInterval, 100);
    assert.equal(policy.overscan, 300);
  }
  const normal = readerPerformancePolicy({
    cores: 8,
    memory: 8,
    pixelRatio: 3,
  });
  assert.equal(normal.lowPower, false);
  assert.equal(normal.pixelRatio, 2);
  assert.equal(normal.analysisConcurrency, 2);
  assert.equal(normal.streamInterval, 60);
  assert.equal(readerPerformancePolicy().lowPower, false);
  assert.equal(readerPerformancePolicy({ pixelRatio: 0 }).pixelRatio, 1);
  assert.equal(readerPerformancePolicy({ pixelRatio: 1.25 }).pixelRatio, 1.25);
});

test("extreme zoom cannot allocate more than the page pixel budget", () => {
  for (const policy of [
    readerPerformancePolicy(),
    readerPerformancePolicy({ cores: 2 }),
  ]) {
    for (const [width, height] of [
      [840, 1087],
      [1680, 2174],
      [6000, 9000],
    ]) {
      const ratio = canvasPixelRatio(width, height, policy);
      assert.ok(width * height * ratio ** 2 <= policy.canvasPixels + 0.01);
      assert.ok(ratio <= policy.pixelRatio);
    }
  }
});

test("cached page lookup handles boundaries with logarithmic reads even in a huge document", () => {
  assert.equal(pageAtScroll([], 0), 1);
  assert.equal(pageAtScroll([100, 200, 300], -20), 1);
  assert.equal(pageAtScroll([100, 200, 300], 99), 1);
  assert.equal(pageAtScroll([100, 200, 300], 100), 2);
  assert.equal(pageAtScroll([100, 200, 300], 300), 3);
  let reads = 0;
  const bottoms = new Proxy(
    Array.from({ length: 10000 }, (_, i) => (i + 1) * 100),
    {
      get(target, key, receiver) {
        if (typeof key === "string" && /^\d+$/.test(key)) reads++;
        return Reflect.get(target, key, receiver);
      },
    },
  );
  assert.equal(pageAtScroll(bottoms, 523456), 5235);
  assert.ok(reads <= 14, `Expected binary search, got ${reads} page reads`);
});

function paper(texts: string[]): PaperData {
  return {
    title: "Test",
    outline: [],
    pages: texts.map((text, i) => ({
      number: i + 1,
      text,
      width: 612,
      height: 792,
      figures: [],
    })),
  };
}

test("context cache keeps all short-paper text and long papers keep active and keyword pages", () => {
  const short = paper(["First page", "Second page"]);
  assert.equal(
    buildContext(short, 1),
    "[p. 1]\nFirst page\n\n[p. 2]\nSecond page",
  );
  assert.equal(buildContext(short, 2, "Second"), buildContext(short, 1));
  const long = paper(
    Array.from({ length: 16 }, (_, i) =>
      (i === 13 ? "keyword keyword " : "unrelated ").repeat(1500),
    ),
  );
  const context = buildContext(long, 8, "keyword KEYWORD");
  assert.ok(context.length <= 150000);
  for (const number of [1, 2, 7, 8, 9, 14])
    assert.ok(context.includes(`[p. ${number}]\n`));
  assert.ok(!context.includes("[p. 16]\n"));
});

test("PDF extraction obeys concurrency limits, releases only offscreen pages, and retains every page", async () => {
  for (const concurrency of [1, 2]) {
    let pending = 0;
    let peak = 0;
    const cleaned: number[] = [];
    const pdf = {
      numPages: 5,
      getMetadata: async () => ({ info: { Title: "Test" } }),
      getOutline: async () => [],
      getPage: async (number: number) =>
        ({
          getViewport: () => ({ width: 612, height: 792 }),
          getTextContent: async () => {
            peak = Math.max(peak, ++pending);
            await delay(5);
            pending--;
            return { items: [] };
          },
          cleanup: () => {
            cleaned.push(number);
            return true;
          },
        }) as unknown as PDFPageProxy,
    } as unknown as PDFDocumentProxy;
    const result = await extractPaper(pdf, "test.pdf", () => false, undefined, {
      concurrency,
      cleanupPage: (number) => number > 2,
    });
    assert.equal(result?.pages.length, 5);
    assert.equal(peak, concurrency);
    assert.deepEqual(cleaned, [3, 4, 5]);
    assert.equal(await extractPaper(pdf, "test.pdf", () => true), null);
  }
});

test("cancelling the last analysis batch cannot publish an obsolete paper", async () => {
  let cancelled = false;
  let cleaned = false;
  const pdf = {
    numPages: 1,
    getMetadata: async () => null,
    getOutline: async () => [],
    getPage: async () =>
      ({
        getViewport: () => ({ width: 612, height: 792 }),
        getTextContent: async () => {
          cancelled = true;
          return { items: [] };
        },
        cleanup: () => {
          cleaned = true;
          return true;
        },
      }) as unknown as PDFPageProxy,
  } as unknown as PDFDocumentProxy;
  assert.equal(
    await extractPaper(pdf, "test.pdf", () => cancelled, undefined, {
      cleanupPage: () => true,
    }),
    null,
  );
  assert.equal(cleaned, true);
});
