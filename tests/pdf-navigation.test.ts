import { test } from "node:test";
import assert from "node:assert/strict";
import {
  wheelPdfZoom,
  MIN_PDF_ZOOM,
  MAX_PDF_ZOOM,
} from "../src/lib/pdf-navigation";

test("PDF wheel zoom follows direction and inverse gestures restore the scale", () => {
  const larger = wheelPdfZoom(1, -120, 0, 800);
  const smaller = wheelPdfZoom(1, 120, 0, 800);
  assert.ok(larger > 1);
  assert.ok(smaller < 1);
  assert.equal(wheelPdfZoom(larger, 120, 0, 800), 1);
});

test("pixel, line, and page wheels normalize to the same PDF scale", () => {
  assert.equal(wheelPdfZoom(1, 48, 0, 800), wheelPdfZoom(1, 3, 1, 800));
  assert.equal(wheelPdfZoom(1, 160, 0, 800), wheelPdfZoom(1, 0.2, 2, 800));
  assert.equal(wheelPdfZoom(1, -240, 0, 800), wheelPdfZoom(1, -1, 2, 800));
});

test("PDF zoom is bounded and an extreme wheel cannot cause an enormous jump", () => {
  assert.equal(wheelPdfZoom(MAX_PDF_ZOOM, -120, 0, 800), MAX_PDF_ZOOM);
  assert.equal(wheelPdfZoom(MIN_PDF_ZOOM, 120, 0, 800), MIN_PDF_ZOOM);
  assert.equal(wheelPdfZoom(1, -1e9, 0, 800), wheelPdfZoom(1, -240, 0, 800));
  assert.equal(wheelPdfZoom(1, 1e9, 0, 800), wheelPdfZoom(1, 240, 0, 800));
  assert.equal(wheelPdfZoom(1.9, -240, 0, 800), MAX_PDF_ZOOM);
  assert.equal(wheelPdfZoom(0.6, 240, 0, 800), MIN_PDF_ZOOM);
});

test("zero and invalid wheel deltas leave PDF scale unchanged", () => {
  for (const value of [0, NaN, Infinity, -Infinity])
    assert.equal(wheelPdfZoom(1.25, value, 0, 800), 1.25);
});
