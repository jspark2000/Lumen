import assert from "node:assert/strict";
import { test } from "node:test";
import { getDocument, OPS } from "pdfjs-dist/legacy/build/pdf.mjs";
import { readDrawingGeometry } from "../src/lib/pdf-drawing-geometry";
import { detectVisualBounds } from "../src/lib/visual-bounds";
import type { Figure, Rect } from "../src/lib/types";
import { matchVisualCaption } from "../src/lib/pdf-captions";
import { PdfAnalysisSession } from "../src/lib/pdf-analysis";
import type { PageTextBox } from "../src/lib/page-layout";

const viewport = { width: 600, height: 800, transform: [1, 0, 0, 1, 0, 0] };
const drawing = (left: number, top: number, right: number, bottom: number) => ({
  left,
  top,
  right,
  bottom,
});
const line = (
  text: string,
  x: number,
  y: number,
  width: number,
): PageTextBox => ({
  text,
  x: x / 600,
  y: y / 800,
  width: width / 600,
  height: 10 / 800,
});
function caption(label: string, x: number, y: number, width = 450): Figure {
  return {
    id: label,
    label,
    kind: label.includes("Table") ? "table" : "figure",
    page: 1,
    caption: `${label}: Results`,
    y: y / 800,
    captionRect: {
      x: x / 600,
      y: y / 800,
      width: width / 600,
      height: 10 / 800,
    },
  };
}

test("publisher caption formats include spaced capitals, appendix and extended-data labels", () => {
  for (const [text, label] of [
    ["F I G U R E 4 | Generation quality", "Figure 4"],
    ["T A B L E 2 Results", "Table 2"],
    ["Table A1: Ablation", "Table A1"],
    ["Fig. S2. Supplement", "Figure S2"],
    ["Extended Data Fig. 5 | Embeddings", "Extended Data Figure 5"],
    ["Supplementary Table 3 Results", "Supplementary Table 3"],
    ["Fig. 2. In silico evaluation", "Figure 2"],
  ])
    assert.equal(matchVisualCaption(text)?.label, label);
  for (const text of [
    "Figure 2 shows the results",
    "Table 2, as reported",
    "Figure 2 and 3",
    "Table 1 in the appendix",
  ])
    assert.equal(matchVisualCaption(text), null);
});

test("adjacent tables stay in their own columns, including text and footnotes", () => {
  const figures = [
    caption("Table 2", 40, 80, 230),
    caption("Table 3", 310, 80, 240),
  ];
  const rects = detectVisualBounds(
    viewport,
    new Float64Array(),
    figures,
    [line("Left note", 40, 245, 180), line("Right note", 310, 305, 190)],
    [drawing(40, 95, 270, 240), drawing(310, 95, 550, 300)],
  );
  const left = rects.get("Table 2")!,
    right = rects.get("Table 3")!;
  assert.ok(left && right);
  assert.ok(left.x + left.width < right.x);
  assert.ok((left.y + left.height) * 800 < 270);
  assert.ok((right.y + right.height) * 800 >= 315);
});

test("avermitilol-style Table 1 has a separate caption line and widely spaced outer rules", () => {
  const session = new PdfAnalysisSession();
  const item = (str: string, x: number, y: number, width: number) => ({
    str, dir: "ltr", transform: [7, 0, 0, 7, x, y], width, height: 7,
    fontName: "test", hasEOL: true,
  });
  session.page({ number: 3, viewport, items: [
    item("Table 1 and Table S1 list the strains.", 40, 400, 240),
    item("The neighboring column continues its body text here.", 40, 71, 240),
    item("Table 1", 307, 61, 25),
    item("Bacterial strains and plasmids used.", 307, 71, 114),
    item("Name", 313, 84, 17),
    item("Relevant characteristics", 371, 84, 68),
    item("Reference", 511, 84, 30),
    ...Array.from({ length: 22 }, (_, i) => [
      item(`S${i}`, 313, 105 + i * 16, 20),
      item("A description of the modified strain.", 371, 105 + i * 16, 95),
      item("This study", 511, 105 + i * 16, 30),
    ]).flat(),
    item("The article body resumes below the table with another paragraph.", 307, 500, 245),
    item("Further details of the methods are described in this section.", 307, 510, 245),
  ] });
  session.visuals(3, new Float64Array([
    3, 307, 75, 558, 75, 0, 0,
    3, 307, 88, 558, 88, 0, 0,
    3, 307, 461, 558, 461, 0, 0,
  ]));
  const figures = session.getPage(3).data.figures;
  assert.equal(figures.length, 1);
  const fig = figures[0];
  assert.equal(fig.label, "Table 1");
  assert.equal(fig.caption, "Table 1 Bacterial strains and plasmids used.");
  assert.ok(fig.rect);
  assert.ok(fig.rect.x * 600 > 290, "neighboring prose stays outside the table");
  assert.ok(fig.rect.y * 800 <= 77, "column headings stay inside the table");
  assert.ok((fig.rect.y + fig.rect.height) * 800 >= 461, "the final row and bottom rule are included");
  assert.ok((fig.rect.y + fig.rect.height) * 800 < 490, "body prose below the table stays outside");
});

test("standalone labels require an aligned nearby description, not a wrapped reference", () => {
  assert.equal(matchVisualCaption("Table 1"), null);
  assert.equal(matchVisualCaption("Table 1", "and Table 2 list the strains."), null);
  for (const [x, y] of [[90, 111], [50, 160]]) {
    const session = new PdfAnalysisSession();
    session.page({ number: 1, viewport, items: [
      { str: "Table 1", dir: "ltr", transform: [10, 0, 0, 10, 50, 100], width: 35, height: 10, fontName: "test", hasEOL: true },
      { str: "Bacterial strains and plasmids used.", dir: "ltr", transform: [10, 0, 0, 10, x, y], width: 200, height: 10, fontName: "test", hasEOL: true },
    ] });
    assert.deepEqual(session.getPage(1).data.figures, []);
  }
});

test("distant matching rules separated by prose are not joined without table rows", () => {
  const rect = detectVisualBounds(viewport, new Float64Array(),
    [caption("Table 1", 40, 60)],
    Array.from({ length: 20 }, (_, i) => line(
      "This is a paragraph in the main article, not a row of table cells.",
      40, 110 + i * 16, 250,
    )),
    [drawing(40, 80, 290, 80), drawing(40, 96, 290, 96), drawing(40, 450, 290, 450)],
  ).get("Table 1")!;
  assert.ok(rect);
  assert.ok((rect.y + rect.height) * 800 < 110);
});

test("a decorative rule above the caption does not replace the table below it", () => {
  const rect = detectVisualBounds(
    viewport,
    new Float64Array(),
    [caption("Table 1", 40, 100)],
    [],
    [
      drawing(40, 97, 550, 97),
      drawing(40, 118, 550, 118),
      drawing(40, 220, 550, 220),
    ],
  ).get("Table 1")!;
  assert.ok(rect.y * 800 >= 110);
  assert.ok((rect.y + rect.height) * 800 >= 228);
});

test("bottom captions connect to the table above, while headers and sparse rows remain in the crop", () => {
  const rect = detectVisualBounds(
    viewport,
    new Float64Array(),
    [caption("Table 1", 40, 300)],
    [
      line("Model Accuracy", 40, 105, 300),
      line("A 90", 40, 130, 300),
      line("B 91", 40, 145, 300),
    ],
    [drawing(40, 120, 550, 120), drawing(40, 210, 550, 210)],
  ).get("Table 1")!;
  assert.ok(rect.y * 800 <= 105);
  assert.ok((rect.y + rect.height) * 800 < 300);
});

test("separated figure panels are joined and intervening body paragraphs stop vertical growth", () => {
  const figures = [caption("Figure 1", 40, 500)];
  const rect = detectVisualBounds(
    viewport,
    new Float64Array(),
    figures,
    [
      line(
        "This paragraph belongs to the main article text above the figure.",
        40,
        300,
        480,
      ),
      line(
        "It must not be included in the figure region or connect diagrams.",
        40,
        312,
        480,
      ),
    ],
    [
      drawing(40, 180, 550, 280),
      drawing(40, 350, 220, 480),
      drawing(310, 350, 550, 480),
    ],
  ).get("Figure 1")!;
  assert.ok(rect.width * 600 >= 510);
  assert.ok(rect.y * 800 > 320);
});

test("Caliby Figure 3 excludes a short paragraph ending immediately above its image", () => {
  const rect = detectVisualBounds(
    viewport,
    new Float64Array(),
    [caption("Figure 3", 108, 340, 396)],
    [
      line("Structural signal improves the predicted confidence of designed sequences.", 108, 72, 396),
      line("The larger model also reduces recovery of the original native sequence.", 108, 83, 396),
      line("Ensemble conditioning can average out non-structural signal learned", 108, 94, 396),
      line("by larger models (Figure 3a).", 108, 105, 116),
    ],
    [drawing(108, 127, 504, 332)],
  ).get("Figure 3")!;
  assert.ok(rect);
  assert.ok(rect.y * 800 > 115, "the entire paragraph must stay outside the crop");
  assert.ok(rect.y * 800 <= 127 && (rect.y + rect.height) * 800 >= 332);
});

test("short paragraph continuations stop growth without removing nearby plot labels", () => {
  const rect = detectVisualBounds(
    viewport,
    new Float64Array(),
    [caption("Figure 3", 108, 340, 396)],
    [
      line("Structural signal improves the predicted confidence of designed sequences.", 108, 72, 396),
      line("The larger model also reduces recovery of the original native sequence.", 108, 83, 396),
      line("with ensemble conditioning", 108, 94, 130),
      line("and averaging.", 108, 105, 65),
      line("a", 108, 125, 7),
      line("Mean sequence recovery (%)", 116, 141, 135),
      line("Average ensemble RMSD", 168, 305, 125),
    ],
    [drawing(134, 136, 504, 300)],
  ).get("Figure 3")!;
  assert.ok(rect);
  assert.ok(rect.y * 800 > 115, "short trailing lines must not pull the crop upward");
  assert.ok(rect.x * 600 <= 108 && rect.y * 800 <= 125, "panel labels must remain visible");
  assert.ok((rect.y + rect.height) * 800 >= 315, "axis titles must remain visible");
});

test("side captions ignore tall column-gutter paths and retain all diagram panels", () => {
  const fig = caption("Figure 2", 420, 60, 150);
  fig.captionRect!.height = 390 / 800;
  const rect = detectVisualBounds(
    viewport,
    new Float64Array(),
    [fig],
    [
      line(
        "This body paragraph is below the actual diagram and has many words.",
        40,
        550,
        150,
      ),
      line(
        "Another paragraph line provides evidence of body prose in this column.",
        40,
        562,
        150,
      ),
    ],
    [drawing(200, 50, 212, 730), drawing(40, 60, 390, 430)],
  ).get("Figure 2")!;
  assert.ok(rect.height * 800 < 400);
  assert.ok((rect.x + rect.width) * 600 < 420);
});

test("RRM Figure 4 stays in its column when neighboring prose contains short headings and math fragments", () => {
  // Layout of page 7: a raster scatter plot in the left column, with a heading
  // and split degree symbols in the article column immediately to its right.
  // Mirror it as well: the boundary must not assume figures are on the left.
  for (const mirrored of [false, true]) {
    const mirror = (box: PageTextBox): PageTextBox => mirrored
      ? { ...box, x: 1 - box.x - box.width } : box;
    const fig = caption("Figure 4", 48, 580, 240);
    if (mirrored) fig.captionRect!.x = 1 - fig.captionRect!.x - fig.captionRect!.width;
    const rect = detectVisualBounds(viewport, new Float64Array(), [fig], [
      line("The neighboring column describes the orientation of the two domains.", 310, 380, 240),
      line("Another paragraph line explains the available experimental structures.", 310, 392, 240),
      line("Inter-domain orientation", 310, 434, 115),
      line("The orientation is characterized by vectors in the conserved strands.", 310, 448, 240),
      line("These vectors describe the relative arrangement of the two domains.", 310, 460, 240),
      line("The ranges are calculated from the selected positions in each domain.", 310, 530, 240),
      line("to 180", 310, 546, 27),
      line("\u00b0", 340, 546, 4),
      line("The next line continues the explanation of these measured angles.", 310, 558, 240),
      line("Both RRMs bound/Unbound", 110, 368, 160),
      line("AF-PDB RMSD", 110, 564, 120),
    ].map(mirror), [mirrored ? drawing(310, 380, 550, 558) : drawing(50, 380, 290, 558)]).get(fig.id)!;
    assert.ok(rect);
    assert.ok(rect.y * 800 <= 368 && (rect.y + rect.height) * 800 >= 574,
      "plot title and axis labels are retained");
    const bounds = [rect.x * 600, (rect.x + rect.width) * 600];
    assert.ok(mirrored ? bounds[0] > 300 : bounds[1] < 300,
      "neighboring headings and formula fragments must stay outside the figure");
  }
});

test("table column headings are trimmed from caption text at the first table rule", () => {
  const session = new PdfAnalysisSession();
  const item = (str: string, y: number) => ({
    str,
    dir: "ltr",
    transform: [10, 0, 0, 10, 50, y],
    width: 400,
    height: 10,
    fontName: "test",
    hasEOL: true,
  });
  session.page({
    number: 1,
    viewport,
    items: [
      item("Table 2: Inverse folding comparison", 100),
      item("Method Recovery Accuracy", 114),
    ],
  });
  session.visuals(
    1,
    new Float64Array([3, 50, 102, 500, 102, 0, 0, 3, 50, 180, 500, 180, 0, 0]),
  );
  const fig = session.getPage(1).data.figures[0];
  assert.equal(fig.caption, "Table 2: Inverse folding comparison");
  assert.ok(fig.rect!.y * 800 <= 104);
  assert.ok((fig.rect!.y + fig.rect!.height) * 800 >= 180);
});

test("a table above a multi-panel figure does not absorb its plots or enter the figure crop", () => {
  const figures = [caption("Figure 4", 40, 600), caption("Table 2", 40, 60)];
  const rects = detectVisualBounds(
    viewport,
    new Float64Array(),
    figures,
    [],
    [
      drawing(40, 80, 550, 140),
      drawing(85, 180, 180, 280),
      drawing(310, 180, 405, 280),
      drawing(60, 315, 540, 590),
    ],
  );
  const table = rects.get("Table 2")!,
    figure = rects.get("Figure 4")!;
  assert.ok((table.y + table.height) * 800 < 160);
  assert.ok(figure.y * 800 > 160 && figure.y * 800 <= 180);
  assert.ok((figure.y + figure.height) * 800 >= 590);
});

test("small vector primitives can form a complete figure", () => {
  const boxes = Array.from({ length: 12 }, (_, i) =>
    drawing(40 + i * 12, 150, 48 + i * 12, 170),
  );
  const rect = detectVisualBounds(
    viewport,
    new Float64Array(),
    [caption("Figure 1", 40, 190)],
    [],
    boxes,
  ).get("Figure 1")!;
  assert.ok(rect.width * 600 >= 140);
});

test("a large diagram above its caption wins over a small decorative path below it", () => {
  const fig = caption("Figure 1", 40, 410, 250);
  fig.captionRect!.height = 100 / 800;
  const rect = detectVisualBounds(
    viewport,
    new Float64Array(),
    [fig],
    [],
    [drawing(40, 50, 550, 400), drawing(210, 511, 400, 520)],
  ).get("Figure 1")!;
  assert.ok(rect.y * 800 < 50 && rect.height * 800 > 350);
});

test("text extraction joining neighboring prose to table cells cannot widen a narrow table", () => {
  const rect = detectVisualBounds(
    viewport,
    new Float64Array(),
    [caption("Table 1", 300, 100, 250)],
    [
      line(
        "A paragraph in the other column joins Model 0.95 0.80",
        40,
        135,
        500,
      ),
    ],
    [drawing(300, 120, 550, 190)],
  ).get("Table 1")!;
  assert.ok(rect.x * 600 >= 290);
});

test("a long side caption can describe several shorter panels", () => {
  const fig = caption("Figure 2", 420, 50, 150);
  fig.captionRect!.height = 390 / 800;
  const panels = [55, 180, 305].flatMap((y) => [
    drawing(40, y, 210, y + 110),
    drawing(230, y, 400, y + 110),
  ]);
  const rect = detectVisualBounds(
    viewport,
    new Float64Array(),
    [fig],
    [],
    panels,
  ).get("Figure 2")!;
  assert.ok(rect && rect.y * 800 <= 55);
  assert.ok(rect.width * 600 >= 360 && rect.height * 800 >= 360);
  assert.ok((rect.x + rect.width) * 600 < 420);
});

// Small original PDFs exercise PDF.js operator ordering without redistributing
// the user's paper. The first two cases reproduce its clipped-image geometry.
function makePdf(content: string, form?: string): Uint8Array {
  const stream = (dictionary: string, text: string) =>
    `<< ${dictionary} /Length ${Buffer.byteLength(text)} >>\nstream\n${text}\nendstream`;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 596 842] /Resources << /XObject << /Im 5 0 R /Fm 6 0 R >> >> /Contents 4 0 R >>",
    stream("", content),
    stream(
      "/Type /XObject /Subtype /Image /Width 1 /Height 1 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /ASCIIHexDecode",
      "FF0000>",
    ),
    stream(
      "/Type /XObject /Subtype /Form /BBox [10 20 210 120] /Matrix [1 0 0 1 60 180] /Resources << /XObject << /Im 5 0 R >> >>",
      form || "",
    ),
  ];
  let pdf = "%PDF-1.7\n";
  const offsets = [0];
  objects.forEach((object, index) => {
    offsets.push(Buffer.byteLength(pdf));
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
  });
  const xref = Buffer.byteLength(pdf);
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  pdf += offsets
    .slice(1)
    .map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`)
    .join("");
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new Uint8Array(Buffer.from(pdf));
}

async function bounds(
  content: string,
  y: number,
  form?: string,
  kind: Figure["kind"] = "figure",
) {
  const task = getDocument({
    data: makePdf(`1 0 0 -1 0 842 cm\n${content}`, form),
  });
  try {
    const page = await (await task.promise).getPage(1);
    const geometry = await readDrawingGeometry(page, OPS, () => false);
    assert.ok(geometry);
    return detectVisualBounds(page.getViewport({ scale: 1 }), geometry, [
      {
        id: "test",
        kind,
        label: "Figure 1",
        caption: "test",
        page: 1,
        y: y / 842,
      },
    ]).get("test");
  } finally {
    await task.destroy();
  }
}

function expectBox(rect: Rect | undefined, box: number[]) {
  assert.ok(
    rect,
    "clipped visual should have a crop, not fall back to the page",
  );
  const actual = [
    rect.x * 596,
    rect.y * 842,
    (rect.x + rect.width) * 596,
    (rect.y + rect.height) * 842,
  ];
  actual.forEach((value, index) =>
    assert.ok(Math.abs(value - box[index]) < 0.01, `${actual} != ${box}`),
  );
}

for (const clip of ["W", "W*"]) {
  test(`ProstT5 Figure 1 geometry respects ${clip} clipping before matching its caption`, async () => {
    expectBox(
      await bounds(
        `q 72 197 440 184 re ${clip} n q 440 0 0 -247 72 422 cm /Im Do Q Q`,
        394,
      ),
      [64, 189, 520, 389],
    );
  });
  test(`ProstT5 Figure 2 geometry respects ${clip} clipping before matching its caption`, async () => {
    expectBox(
      await bounds(
        `q 65 315 465 193 re ${clip} n q 479 0 0 -271 51 569 cm /Im Do Q Q`,
        517,
      ),
      [57, 307, 538, 516],
    );
  });
}

test("nested clips intersect in page coordinates and restore with graphics state", async () => {
  expectBox(
    await bounds(
      `
    q 50 100 400 300 re W n
      q 1 0 0 1 50 50 cm 50 100 200 150 re W* n
        q 500 0 0 -500 0 500 cm /Im Do Q
      Q
      q 150 0 0 -80 300 380 cm /Im Do Q
    Q
    q 40 0 0 -40 460 380 cm /Im Do Q
  `,
      395,
    ),
    [92, 142, 508, 388],
  );
});

test("fully clipped images and clip-only paths cannot become figure candidates", async () => {
  assert.equal(
    await bounds(
      "q 50 100 200 200 re W n 100 0 0 -100 300 300 cm /Im Do Q",
      320,
    ),
    undefined,
  );
  assert.equal(await bounds("50 100 200 200 re W n", 320), undefined);
  assert.equal(
    await bounds(
      "50 100 100 100 re W n 300 100 100 100 re W n 500 0 0 -400 0 400 cm /Im Do",
      420,
    ),
    undefined,
  );
});

test("Form XObject bounding box clips its transformed image", async () => {
  expectBox(
    await bounds("/Fm Do", 315, "300 0 0 -200 0 200 cm /Im Do"),
    [62, 192, 278, 308],
  );
});

test("clipping preserves visible zero-height table rules", async () => {
  expectBox(
    await bounds(
      "q 50 200 300 100 re W n 0 220 m 500 220 l S 0 280 m 500 280 l S Q",
      190,
      undefined,
      "table",
    ),
    [42, 212, 358, 288],
  );
});

test("a plate keeps its picture page when the legend is on the next page", () => {
  const session = new PdfAnalysisSession();
  session.page({ number: 1, viewport, items: [] });
  session.visuals(1, new Float64Array([3, 60, 70, 530, 650, 0, 0]));
  session.page({ number: 2, viewport, items: [{
    str: "Fig. 3 | Evaluation results", dir: "ltr", transform: [10, 0, 0, 10, 45, 65],
    width: 160, height: 10, fontName: "test", hasEOL: true,
  }] });
  session.visuals(2, new Float64Array());
  const [plate, legend] = session.finish().pages;
  assert.equal(plate.figures[0]?.label, "Figure 3");
  assert.equal(plate.figures[0]?.page, 1);
  assert.ok(plate.figures[0]?.rect);
  assert.equal(plate.figures[0]?.captionRect, undefined);
  assert.deepEqual(legend.figures, []);
});
