import { test } from "node:test";
import assert from "node:assert/strict";
import {
  readTranslationWidth,
  clampTranslationWidth,
  markTranslationSource,
  prepareVisualMarkdown,
  copyTranslation,
  translationVisuals,
} from "../src/lib/translation-visuals";
import { extractTranslationBodies } from "../src/lib/translation-source";
import { POST } from "../src/app/api/codex/route";

const visuals = [
  {
    id: "3-figure-1",
    label: "Figure 1",
    caption: "Figure 1: Original caption.",
  },
];

test("translation width restoration validates and bounds only a numeric preference", () => {
  for (const value of [null, "bad", "null", '"900px"', "{}", "true"])
    assert.equal(readTranslationWidth(value), 1);
  assert.equal(readTranslationWidth("1.5"), 1.5);
  assert.equal(readTranslationWidth("999"), 2.5);
  assert.equal(readTranslationWidth("-1"), 0.65);
  assert.equal(clampTranslationWidth(Infinity), 1);
});

test("visual markers preserve caption order, deduplicate, reject unknown IDs, and stay hidden when partial", () => {
  assert.equal(
    markTranslationSource(
      "Body.\nFigure 1: Original caption.\nAfter.",
      visuals,
    ),
    "Body.\n[[LUMEN_VISUAL:3-figure-1]]\nFigure 1: Original caption.\nAfter.",
  );
  const rendered = prepareVisualMarkdown(
    "본문\n\n[[LUMEN_VISUAL:3-figure-1]]\n\nFigure 1: 한글 캡션.\n\n[[LUMEN_VISUAL:3-figure-1]]\n[[LUMEN_VISUAL:evil]]",
    visuals,
    true,
  );
  assert.equal((rendered.match(/!\[Figure 1\]/g) || []).length, 1);
  assert.ok(rendered.includes("한글 캡션"));
  assert.ok(!rendered.includes("LUMEN_VISUAL") && !rendered.includes("evil"));
  assert.equal(
    prepareVisualMarkdown("본문\n[[LUMEN_VISUAL:3-fig", visuals, false).trim(),
    "본문",
  );
  assert.ok(!prepareVisualMarkdown("부분 번역", visuals, false).includes("!["));
  assert.ok(
    prepareVisualMarkdown("Figure 1: 한글 캡션.", visuals, true).startsWith(
      "![Figure 1]",
    ),
  );
  assert.ok(
    prepareVisualMarkdown("본문", visuals, true).includes("![Figure 1]"),
  );
  assert.equal(
    copyTranslation("[[LUMEN_VISUAL:3-figure-1]]\n\nFigure 1: 한글 캡션."),
    "Figure 1: 한글 캡션.",
  );
});

test("preserved tables never render a reconstructed Markdown table or duplicate original image", () => {
  const tables = [
    { id: "6-table-1", label: "Table 1", caption: "Table 1: Results." },
  ];
  const rendered = prepareVisualMarkdown(
    "[[LUMEN_VISUAL:6-table-1]]\n\n![Table 1](/__lumen_visual__/6-table-1)\n\nTable 1: 한글 설명.\n\n| 잘못 재작성한 표 | 수치 |\n|---|---|\n| 모델 | 99 |\n\n다음 본문.",
    tables,
    true,
  );
  assert.equal((rendered.match(/!\[Table 1\]/g) || []).length, 1);
  assert.ok(!rendered.includes("잘못 재작성") && !rendered.includes("99"));
  assert.ok(rendered.includes("한글 설명") && rendered.includes("다음 본문"));
  const before = [{ ...tables[0], captionPosition: "before" as const }];
  assert.ok(
    markTranslationSource("Table 1: Results.\nBody.", before).startsWith(
      "Table 1: Results.\n[[LUMEN_VISUAL:6-table-1]]",
    ),
  );
  const captionAbove = prepareVisualMarkdown(
    "Table 1: 한글 설명.\n\n다음 본문.",
    before,
    true,
  );
  assert.ok(
    captionAbove.indexOf("한글 설명") < captionAbove.indexOf("![Table 1]"),
  );
  assert.ok(
    captionAbove.indexOf("![Table 1]") < captionAbove.indexOf("다음 본문"),
  );
});

test("translation source excludes diagram/table cells while retaining every caption continuation", () => {
  const body = extractTranslationBodies([
    {
      number: 3,
      text: "raw",
      visuals: [{ x: 0.1, y: 0.1, width: 0.8, height: 0.4 }],
      captions: [{ x: 0.1, y: 0.48, width: 0.8, height: 0.05 }],
      lines: [
        {
          text: "Axis label: English stays in original image",
          x: 0.2,
          y: 0.2,
          width: 0.5,
          height: 0.015,
        },
        {
          text: "Figure 1: Caption line one",
          x: 0.1,
          y: 0.48,
          width: 0.8,
          height: 0.015,
        },
        {
          text: "Caption continuation must be translated.",
          x: 0.1,
          y: 0.495,
          width: 0.8,
          height: 0.015,
        },
        {
          text: "Scientific body outside the figure must be translated.",
          x: 0.1,
          y: 0.6,
          width: 0.8,
          height: 0.015,
        },
      ],
    },
  ]).get(3)!;
  assert.ok(!body.includes("Axis label"));
  assert.ok(
    body.includes("Caption line one") &&
      body.includes("Caption continuation") &&
      body.includes("Scientific body"),
  );
});

test("visual metadata rejects other pages, duplicates, excessive lists, and path injection before starting Codex", async () => {
  const base = {
    mode: "translate",
    title: "Paper",
    page: 3,
    pageText: "Body",
    context: "",
  };
  for (const invalid of [
    [{ ...visuals[0], id: "2-figure-1" }],
    [visuals[0], visuals[0]],
    [{ ...visuals[0], id: "../../private" }],
    Array.from({ length: 25 }, (_, i) => ({
      ...visuals[0],
      id: `3-figure-${i}`,
    })),
  ]) {
    const response = await POST(
      new Request("http://127.0.0.1:3000/api/codex", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...base, translationVisuals: invalid }),
      }),
    );
    assert.equal(response.status, 400);
  }
});
