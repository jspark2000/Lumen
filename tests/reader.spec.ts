import { savedSession } from "./storage-helpers";
import { test, expect, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";

type Payload = {
  prompt?: { profile: string; common?: string; task?: string };
  mode: string;
  page: number;
  question?: string;
  selection?: string;
  pageText: string;
  context: string;
  retrievalSource?: { pages: { number: number; text: string }[] };
  translationContext?: {
    previousPage?: { page: number; text: string };
    nextPage?: { page: number; text: string };
  };
  translationVisuals?: { id: string; label: string; caption: string }[];
  image?: string;
  history?: { role: string; text: string }[];
  model?: string;
  reasoning?: string;
};
const explanation =
  "## 쉬운 설명\n\nTransformer는 어텐션을 이용해 문장 안의 관계를 파악합니다. [p. 1]\n\n$$\\mathrm{Attention}(Q,K,V)=\\mathrm{softmax}(QK^T/\\sqrt{d_k})V$$";
const translated =
  "## 어텐션만 있으면 됩니다\n\n우리는 순환과 합성곱 없이 어텐션만을 사용하는 Transformer를 제안합니다.\n\n### 초록\n\n이 모델은 병렬 학습을 통해 번역 품질과 학습 효율을 개선합니다.\n\n$$\n\\mathrm{Attention}(Q,K,V)=\\mathrm{softmax}(QK^T/\\sqrt{d_k})V\n$$\n\n| 모델 | 성능 |\n|---|---|\n| Transformer | 28.4 BLEU |";

async function mockAI(page: Page, requests: Payload[]) {
  await page.route("**/api/codex/models", (route) =>
    route.fulfill({
      json: {
        models: [
          {
            id: "gpt-6.1-sol",
            name: "GPT-6.1-Sol",
            efforts: ["low", "medium", "high", "xhigh", "max"],
          },
          {
            id: "gpt-6-luna",
            name: "GPT-6-Luna",
            efforts: ["low", "medium", "high"],
          },
        ],
        source: "local-cache",
      },
    }),
  );
  await page.route("**/api/codex/status", (route) =>
    route.fulfill({
      json: {
        installed: true,
        authenticated: true,
        version: "codex-cli test",
        model: "Codex default",
        message: "로컬 Codex가 연결되었습니다.",
      },
    }),
  );
  await page.route("**/api/codex", async (route) => {
    const payload = route.request().postDataJSON() as Payload;
    const expectedProfile = payload.mode === "figure"
      ? (payload.selection?.startsWith("Table") ? "table" : payload.selection?.startsWith("사용자가 직접") ? "region" : "figure")
      : payload.mode === "chat" && payload.selection
        ? (payload.question?.startsWith("선택한 문장만") ? "selection-translate" : "explain")
        : payload.mode;
    expect(payload.prompt?.profile).toBe(expectedProfile);
    requests.push(payload);
    await route.fulfill({
      status: 200,
      contentType: "application/x-ndjson",
      body:
        JSON.stringify({
          type: "answer",
          text:
            payload.mode === "translate" ||
            payload.question?.startsWith("선택한 문장만")
              ? translated
              : payload.mode === "brief-summary"
                ? "1. 핵심 기여입니다. [p. 1]\n2. 핵심 방법론입니다. [p. 3]\n3. 주요 실험 결과입니다. [p. 8]"
                : explanation,
        }) +
        "\n" +
        JSON.stringify({ type: "done" }) +
        "\n",
    });
  });
}

type StreamWindow = Window & {
  lumenTestStreams: {
    payload: Payload;
    controller: ReadableStreamDefaultController<Uint8Array>;
    aborted: boolean;
  }[];
};

async function controlledAI(page: Page) {
  await mockAI(page, []);
  await page.addInitScript(() => {
    localStorage.clear();
    const state = window as unknown as StreamWindow;
    state.lumenTestStreams = [];
    const originalFetch = window.fetch.bind(window);
    window.fetch = async (input, init) => {
      const url =
        typeof input === "string"
          ? input
          : input instanceof Request
            ? input.url
            : input.href;
      if (new URL(url, location.href).pathname !== "/api/codex")
        return originalFetch(input, init);
      init?.signal?.throwIfAborted();
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          const stream = {
            payload: JSON.parse(String(init?.body)) as Payload,
            controller,
            aborted: false,
          };
          state.lumenTestStreams.push(stream);
          init?.signal?.addEventListener(
            "abort",
            () => {
              stream.aborted = true;
              try {
                controller.error(new DOMException("Aborted", "AbortError"));
              } catch {
                /* Already cancelled. */
              }
            },
            { once: true },
          );
        },
      });
      return new Response(body, {
        headers: { "Content-Type": "application/x-ndjson" },
      });
    };
  });
}

async function streamEvent(page: Page, event: object) {
  await expect
    .poll(() =>
      page.evaluate(
        () => (window as unknown as StreamWindow).lumenTestStreams.length,
      ),
    )
    .toBeGreaterThan(0);
  await page.evaluate((value) => {
    const stream = (window as unknown as StreamWindow).lumenTestStreams.at(-1)!;
    stream.controller.enqueue(
      new TextEncoder().encode(JSON.stringify(value) + "\n"),
    );
  }, event);
}

test("chat displays successive chunks before done and only enables answer actions after completion", async ({
  page,
}) => {
  await controlledAI(page);
  await ready(page);
  await page
    .getByRole("textbox", { name: "논문에 질문", exact: true })
    .fill("실시간으로 설명해 줘");
  await page.getByRole("button", { name: "질문 보내기", exact: true }).click();
  await streamEvent(page, { type: "status", message: "관련 근거를 추가로 확인하고 있습니다 (1/2)." });
  await expect(page.locator(".thinking")).toContainText("추가로 확인");
  await streamEvent(page, { type: "delta", text: "실시간 첫 문장입니다." });
  const answer = page.locator(".message.assistant").last();
  await expect(answer).toContainText("실시간 첫 문장입니다.");
  await expect(answer).toHaveAttribute("aria-busy", "true");
  await expect(
    page.getByRole("button", { name: "답변 중단", exact: true }),
  ).toBeVisible();
  await expect(
    answer.getByRole("button", { name: "답변 노트로 저장" }),
  ).toHaveCount(0);
  await streamEvent(page, {
    type: "delta",
    text: "\n\n두 번째 문장과 수식 $x^2$입니다.",
  });
  await expect(answer).toContainText("두 번째 문장");
  await expect(answer.locator(".katex")).toBeVisible();
  await streamEvent(page, { type: "done" });
  await expect(answer).toHaveAttribute("aria-busy", "false");
  await expect(
    answer.getByRole("button", { name: "답변 노트로 저장" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "답변 중단", exact: true }),
  ).toHaveCount(0);
});

test("explanation streams while the floating dialog remains draggable and the PDF usable", async ({
  page,
}) => {
  await controlledAI(page);
  await ready(page);
  await selectPassage(page);
  await page
    .getByRole("toolbar", { name: "선택한 문장 작업" })
    .getByRole("button", { name: "쉬운 설명", exact: true })
    .click();
  await streamEvent(page, { type: "delta", text: "설명의 첫 문장입니다." });
  await expect(page.locator(".explanation-answer")).toContainText(
    "설명의 첫 문장",
  );
  await expect(page.locator(".modal-thinking")).toBeVisible();
  const header = (await page
    .locator(".floating-dialog .modal-header")
    .boundingBox())!;
  const original = (await page.locator(".floating-dialog").boundingBox())!;
  await page.mouse.move(header.x + 60, header.y + 16);
  await page.mouse.down();
  // Move away from the viewport's right/bottom clamp, not into it.
  await page.mouse.move(header.x + 10, header.y - 18, { steps: 4 });
  await expect
    .poll(async () => (await page.locator(".floating-dialog").boundingBox())!.x)
    .toBeLessThan(original.x - 40);
  const moved = (await page.locator(".floating-dialog").boundingBox())!;
  await streamEvent(page, {
    type: "delta",
    text: "\n\n설명의 다음 문장입니다.",
  });
  await expect(page.locator(".explanation-answer")).toContainText(
    "설명의 다음 문장",
  );
  const streaming = (await page.locator(".floating-dialog").boundingBox())!;
  expect(original.x - moved.x).toBeGreaterThan(40);
  expect(Math.abs(streaming.x - moved.x)).toBeLessThan(2);
  expect(Math.abs(streaming.y - moved.y)).toBeLessThan(2);
  await page.mouse.up();
  await streamEvent(page, { type: "done" });
  await expect(page.locator(".modal-thinking")).toHaveCount(0);
  await page.getByRole("textbox", { name: "페이지 번호" }).fill("2");
  await page.getByRole("textbox", { name: "페이지 번호" }).press("Enter");
  await expect(page.locator('[data-page="2"] canvas')).toBeVisible();
  await expect(page.getByRole("dialog")).toBeVisible();
});

test("translation appears beside its PDF as chunks arrive and is saved only after done", async ({
  page,
}) => {
  await controlledAI(page);
  await ready(page);
  await page.getByRole("button", { name: "1페이지 번역", exact: true }).click();
  await streamEvent(page, {
    type: "delta",
    text: "## 스트리밍 번역\n\n첫 번째 본문입니다.",
  });
  const translation = page.locator('[data-translation-page="1"]');
  await expect(translation.locator(".translation-paper")).toContainText(
    "첫 번째 본문",
  );
  await expect(translation.getByRole("status")).toContainText("번역 중");
  const original = (await page
    .locator('[data-page="1"] canvas')
    .boundingBox())!;
  const translatedPage = (await translation
    .locator(".translation-canvas")
    .boundingBox())!;
  expect(translatedPage.x).toBeGreaterThan(original.x + original.width);
  expect(Math.abs(translatedPage.y - original.y)).toBeLessThan(2);
  expect(
    await savedSession(page).then(session => session.translations?.[1]),
  ).toBeUndefined();
  await streamEvent(page, { type: "delta", text: "\n\n두 번째 본문입니다." });
  await expect(translation.locator(".translation-paper")).toContainText(
    "두 번째 본문",
  );
  await streamEvent(page, { type: "done" });
  await expect(translation.getByRole("status")).toContainText("번역 완료");
  await expect
    .poll(() =>
      savedSession(page).then(session => session.translations?.[1]),
    )
    .toContain("두 번째 본문");
});

test("stopping translation keeps its partial output visible without caching it as complete", async ({
  page,
}) => {
  await controlledAI(page);
  await ready(page);
  await page.getByRole("button", { name: "1페이지 번역", exact: true }).click();
  await streamEvent(page, {
    type: "delta",
    text: "완료되지 않은 부분 번역입니다.",
  });
  const translation = page.locator('[data-translation-page="1"]');
  await expect(translation.locator(".translation-paper")).toContainText(
    "부분 번역",
  );
  await page
    .getByRole("button", { name: "1페이지 번역 중단", exact: true })
    .click();
  await expect(translation.getByRole("alert")).toContainText(
    "번역을 중단했습니다.",
  );
  await expect(translation.locator(".translation-paper")).toContainText(
    "부분 번역",
  );
  await expect(translation.getByRole("status")).toHaveCount(0);
  expect(
    await savedSession(page).then(session => session.translations?.[1]),
  ).toBeUndefined();
  await translation
    .getByRole("button", { name: "다시 시도", exact: true })
    .click();
  await expect
    .poll(() =>
      page.evaluate(
        () => (window as unknown as StreamWindow).lumenTestStreams.length,
      ),
    )
    .toBe(2);
  await expect(translation.locator(".translation-paper")).toHaveCount(0);
  await streamEvent(page, {
    type: "delta",
    text: "재시도 후 완료된 번역입니다.",
  });
  await streamEvent(page, { type: "done" });
  await expect(translation.getByRole("status")).toContainText("번역 완료");
});

test("failed retranslation keeps the saved version and never marks the new partial draft complete", async ({
  page,
}) => {
  await controlledAI(page);
  await page.addInitScript(() => {
    localStorage.setItem(
      "lumen-session:demo-attention",
      JSON.stringify({
        messages: [],
        notes: [],
        translations: { 1: "기존에 저장된 번역입니다." },
        translationVersions: { 1: 4 },
        bookmarked: false,
        page: 1,
      }),
    );
  });
  await ready(page);
  await page.getByRole("button", { name: "1페이지 번역", exact: true }).click();
  const translation = page.locator('[data-translation-page="1"]');
  await expect(translation.getByRole("status")).toContainText("번역 완료");
  await page
    .getByRole("button", { name: "1페이지 다시 번역하기", exact: true })
    .click();
  await streamEvent(page, {
    type: "delta",
    text: "완성되지 않은 새 번역입니다.",
  });
  await expect(translation.locator(".translation-paper")).toContainText(
    "완성되지 않은",
  );
  await streamEvent(page, { type: "error", message: "연결이 중단되었습니다." });
  await expect(translation.getByRole("alert")).toContainText("연결이 중단");
  await expect(translation.locator(".translation-paper")).toContainText(
    "완성되지 않은",
  );
  await expect(translation.getByRole("status")).toHaveCount(0);
  expect(
    await savedSession(page).then(session => session.translations?.[1]),
  ).toBe("기존에 저장된 번역입니다.");
});

test("an error after streaming retains the generated chat text and shows a separate error", async ({
  page,
}) => {
  await controlledAI(page);
  await ready(page);
  await page
    .getByRole("textbox", { name: "논문에 질문", exact: true })
    .fill("오류 처리");
  await page.getByRole("button", { name: "질문 보내기", exact: true }).click();
  await streamEvent(page, {
    type: "delta",
    text: "지금까지 생성된 설명입니다.",
  });
  await expect(page.locator(".message.assistant")).toContainText(
    "지금까지 생성된",
  );
  await streamEvent(page, { type: "error", message: "연결이 중단되었습니다." });
  await expect(page.locator(".message.error")).toContainText(
    "지금까지 생성된 설명",
  );
  await expect(page.locator(".message.error").getByRole("alert")).toContainText(
    "연결이 중단",
  );
  await expect(
    page.getByRole("button", { name: "질문 보내기", exact: true }),
  ).toBeVisible();
});

async function ready(page: Page) {
  await page.goto("/");
  await expect(
    page.getByRole("button", { name: "1페이지 번역", exact: true }),
  ).toBeEnabled();
  await expect(page.locator('[data-page="1"] .textLayer')).toBeVisible();
}

async function jumpTo(page: Page, number: number) {
  const input = page.getByRole("textbox", { name: "페이지 번호" });
  await input.fill(String(number));
  await input.press("Enter");
  await expect(input).toHaveValue(String(number));
  await expect(
    page.locator(`[data-page="${number}"] .textLayer`),
  ).toBeVisible();
}

for (const modifier of ["Control", "Meta"] as const) {
  test(`${modifier} + drag pans the PDF without selecting text or starting an AI request`, async ({
    page,
  }) => {
    const requests: Payload[] = [];
    await mockAI(page, requests);
    await ready(page);
    for (let i = 0; i < 6; i++)
      await page.getByRole("button", { name: "확대", exact: true }).click();
    const viewport = page.locator(".pdf-scroll");
    await viewport.evaluate((root) =>
      root.scrollTo({ left: 100, top: 200, behavior: "instant" }),
    );
    const before = await viewport.evaluate((root) => ({
      left: root.scrollLeft,
      top: root.scrollTop,
    }));
    const canvas = page.locator('[data-page="1"] .pdf-canvas-wrap');
    await canvas.evaluate((element) => {
      element.setAttribute("data-pan-test", "same-node");
    });
    const box = (await viewport.boundingBox())!;
    const x = box.x + box.width * 0.6;
    const y = box.y + box.height * 0.55;
    await page.keyboard.down(modifier);
    await page.mouse.move(x, y);
    await page.mouse.down();
    await expect(viewport).toHaveAttribute("data-panning", "true");
    await page.mouse.move(x - 90, y - 120, { steps: 12 });
    await page.mouse.up();
    await page.keyboard.up(modifier);
    await expect
      .poll(() => viewport.evaluate((root) => root.scrollTop))
      .toBeCloseTo(before.top + 120, 0);
    expect(await viewport.evaluate((root) => root.scrollLeft)).toBeCloseTo(
      before.left + 90,
      0,
    );
    await expect(viewport).not.toHaveAttribute("data-panning");
    await expect(canvas).toHaveAttribute("data-pan-test", "same-node");
    await expect(
      page.getByRole("toolbar", { name: "선택한 문장 작업" }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("dialog", { name: "선택한 영역", exact: true }),
    ).toHaveCount(0);
    expect(await page.evaluate(() => window.getSelection()?.toString())).toBe(
      "",
    );
    expect(requests).toEqual([]);
  });

  test(`${modifier} + wheel zooms only the PDF at the pointer and keeps a later page in view`, async ({
    page,
  }) => {
    await mockAI(page, []);
    await ready(page);
    await jumpTo(page, 6);
    const viewport = page.locator(".pdf-scroll");
    const box = (await viewport.boundingBox())!;
    const point = { x: box.x + box.width * 0.5, y: box.y + box.height * 0.45 };
    const canvas = page.locator('[data-page="6"] .pdf-canvas-wrap');
    const fractions = () =>
      canvas.evaluate((element, point) => {
        const bounds = element.getBoundingClientRect();
        return {
          x: (point.x - bounds.left) / bounds.width,
          y: (point.y - bounds.top) / bounds.height,
        };
      }, point);
    const before = await fractions();
    const browserBefore = await page.evaluate(() => ({
      ratio: devicePixelRatio,
      width: innerWidth,
      scale: visualViewport?.scale,
    }));
    await page.mouse.move(point.x, point.y);
    await page.keyboard.down(modifier);
    await page.mouse.wheel(0, -120);
    await expect(page.locator(".zoom-value")).toHaveText("127%");
    await expect
      .poll(async () => Math.abs((await fractions()).y - before.y))
      .toBeLessThan(0.003);
    expect((await fractions()).x).toBeCloseTo(before.x, 2);
    await expect(
      page.getByRole("textbox", { name: "페이지 번호" }),
    ).toHaveValue("6");
    await page.mouse.wheel(0, 120);
    await expect(page.locator(".zoom-value")).toHaveText("100%");
    await page.keyboard.up(modifier);
    const browserAfter = await page.evaluate(() => ({
      ratio: devicePixelRatio,
      width: innerWidth,
      scale: visualViewport?.scale,
    }));
    expect(browserAfter).toEqual(browserBefore);
    const scrollBefore = await viewport.evaluate((root) => root.scrollTop);
    await page.mouse.wheel(0, 150);
    await expect
      .poll(() => viewport.evaluate((root) => root.scrollTop))
      .toBeGreaterThan(scrollBefore + 100);
    await expect(page.locator(".zoom-value")).toHaveText("100%");
  });
}

test("modifier panning takes priority over area mode, captures outside the viewer, and ends on Escape or blur", async ({
  page,
}) => {
  const requests: Payload[] = [];
  await mockAI(page, requests);
  await ready(page);
  await page
    .getByRole("button", { name: "그림 영역 선택", exact: true })
    .click();
  const viewport = page.locator(".pdf-scroll");
  const box = (await viewport.boundingBox())!;
  const x = box.x + box.width * 0.45;
  const y = box.y + box.height * 0.55;
  await page.keyboard.down("Control");
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(box.x - 20, y - 100, { steps: 10 });
  await expect
    .poll(() => viewport.evaluate((root) => root.scrollTop))
    .toBeGreaterThan(70);
  await expect(viewport).toHaveAttribute("data-panning", "true");
  await page.keyboard.press("Escape");
  await expect(viewport).not.toHaveAttribute("data-panning");
  await expect(page.locator(".region-banner")).toBeVisible();
  const stopped = await viewport.evaluate((root) => root.scrollTop);
  await page.mouse.move(box.x - 30, y - 170);
  expect(await viewport.evaluate((root) => root.scrollTop)).toBe(stopped);
  await page.mouse.up();
  await page.mouse.move(x, y);
  await page.mouse.down();
  await expect(viewport).toHaveAttribute("data-panning", "true");
  await page.evaluate(() => window.dispatchEvent(new Event("blur")));
  await expect(viewport).not.toHaveAttribute("data-panning");
  await expect(viewport).not.toHaveAttribute("data-pan-ready");
  await page.mouse.up();
  await page.keyboard.up("Control");
  await expect(
    page.getByRole("dialog", { name: "선택한 영역", exact: true }),
  ).toHaveCount(0);
  expect(requests).toEqual([]);
});

test("batched modifier wheels respect zoom bounds and anchor the translation column without scrolling its body", async ({
  page,
}) => {
  await mockAI(page, []);
  await ready(page);
  await page.getByRole("button", { name: "1페이지 번역", exact: true }).click();
  const translation = page.locator(
    '[data-translation-page="1"] .translation-canvas',
  );
  await expect(translation).toContainText("어텐션만 있으면 됩니다");
  const viewport = page.locator(".pdf-scroll");
  await viewport.evaluate((root) => {
    root.scrollTo({ left: root.scrollWidth, top: 120, behavior: "instant" });
  });
  const box = (await viewport.boundingBox())!;
  const point = { x: box.x + box.width * 0.7, y: box.y + box.height * 0.5 };
  const fractions = () =>
    translation.evaluate((element, point) => {
      const bounds = element.getBoundingClientRect();
      return {
        x: (point.x - bounds.left) / bounds.width,
        y: (point.y - bounds.top) / bounds.height,
      };
    }, point);
  const before = await fractions();
  const dispatch = (delta: number, count: number) =>
    page.evaluate(
      ({ point, delta, count }) => {
        const target = document.elementFromPoint(point.x, point.y)!;
        return Array.from({ length: count }, () => {
          const event = new WheelEvent("wheel", {
            bubbles: true,
            cancelable: true,
            ctrlKey: true,
            clientX: point.x,
            clientY: point.y,
            deltaY: delta,
          });
          target.dispatchEvent(event);
          return event.defaultPrevented;
        });
      },
      { point, delta, count },
    );
  expect(await dispatch(-120, 8)).toEqual(Array(8).fill(true));
  await expect(page.locator(".zoom-value")).toHaveText("200%");
  await expect
    .poll(async () => Math.abs((await fractions()).y - before.y))
    .toBeLessThan(0.003);
  expect((await fractions()).x).toBeCloseTo(before.x, 2);
  expect(
    await page
      .locator('[data-translation-page="1"] .translation-scroll')
      .evaluate((root) => root.scrollTop),
  ).toBe(0);
  expect(await dispatch(-120, 2)).toEqual([true, true]);
  await expect(page.locator(".zoom-value")).toHaveText("200%");
  expect(await dispatch(120, 12)).toEqual(Array(12).fill(true));
  await expect(page.locator(".zoom-value")).toHaveText("50%");
  expect(await dispatch(120, 2)).toEqual([true, true]);
  await expect(page.locator(".zoom-value")).toHaveText("50%");
});

test("PDF preloads two pages ahead and behind, reuses warm canvases, and releases distant pages", async ({
  page,
}) => {
  const requests: Payload[] = [];
  await mockAI(page, requests);
  await ready(page);
  const expectWindow = async (center: number) => {
    const expected = Array.from({ length: 15 }, (_, i) => i + 1).filter(
      (number) => Math.abs(number - center) <= 2,
    );
    await expect
      .poll(() =>
        page
          .locator('.pdf-card[data-resident="true"]')
          .evaluateAll((cards) =>
            cards.map((card) => Number((card as HTMLElement).dataset.page)),
          ),
      )
      .toEqual(expected);
    for (const number of expected) {
      await expect(
        page.locator(`[data-page="${number}"] canvas`),
      ).toBeVisible();
      await expect(
        page.locator(`[data-page="${number}"] .textLayer`),
      ).toBeVisible();
    }
  };
  await expectWindow(1);
  await page.locator('[data-page="1"] canvas').evaluate((canvas) => {
    Object.defineProperty(window, "lumenRetiredCanvas", {
      value: canvas,
      configurable: true,
    });
  });
  await jumpTo(page, 7);
  await expectWindow(7);
  await expect(page.locator('[data-page="1"] canvas')).toHaveCount(0);
  await expect
    .poll(() =>
      page.evaluate(() => {
        const canvas = (
          window as unknown as { lumenRetiredCanvas: HTMLCanvasElement }
        ).lumenRetiredCanvas;
        return [canvas.width, canvas.height];
      }),
    )
    .toEqual([0, 0]);
  await page
    .locator('[data-page="9"] canvas')
    .evaluate((canvas) => canvas.setAttribute("data-warm-canvas", "same-node"));
  await jumpTo(page, 9);
  await expectWindow(9);
  await expect(page.locator('[data-page="9"] canvas')).toHaveAttribute(
    "data-warm-canvas",
    "same-node",
  );
  await expect(page.locator('[data-page="5"] canvas')).toHaveCount(0);
  await jumpTo(page, 15);
  await expectWindow(15);
  expect(requests).toEqual([]);
});

test("saved translations preload two pages away without requesting another translation", async ({
  page,
}) => {
  const requests: Payload[] = [];
  await mockAI(page, requests);
  await ready(page);
  await jumpTo(page, 3);
  await page.getByRole("button", { name: "3페이지 번역", exact: true }).click();
  const translation = page.locator('[data-translation-page="3"] .markdown');
  await expect(translation).toContainText("Transformer");
  await jumpTo(page, 5);
  await expect(translation).toContainText("Transformer");
  await expect(page.locator('[data-page="3"] canvas')).toBeVisible();
  await jumpTo(page, 6);
  await expect(translation).toHaveCount(0);
  await expect(page.locator('[data-page="3"] canvas')).toHaveCount(0);
  await jumpTo(page, 5);
  await expect(translation).toContainText("Transformer");
  expect(requests).toHaveLength(1);
});

test.describe("low-power reader", () => {
  test.use({ deviceScaleFactor: 2 });
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, "hardwareConcurrency", { get: () => 2 });
      Object.defineProperty(navigator, "deviceMemory", { get: () => 2 });
    });
  });

  test("five preloaded pages retain the low-power pixel budget even at maximum zoom", async ({
    page,
  }) => {
    await mockAI(page, []);
    await ready(page);
    for (let i = 0; i < 10; i++)
      await page.getByRole("button", { name: "확대", exact: true }).click();
    await expect(page.locator(".zoom-value")).toHaveText("200%");
    await jumpTo(page, 7);
    await expect
      .poll(() =>
        page
          .locator('.pdf-card[data-resident="true"]')
          .evaluateAll((cards) =>
            cards.map((card) => Number((card as HTMLElement).dataset.page)),
          ),
      )
      .toEqual([5, 6, 7, 8, 9]);
    for (const number of [5, 6, 7, 8, 9])
      await expect(
        page.locator(`[data-page="${number}"] canvas`),
      ).toBeVisible();
    const pixels = await page.locator(".pdf-card canvas").evaluateAll((nodes) =>
      nodes.map((node) => {
        const canvas = node as HTMLCanvasElement;
        return canvas.width * canvas.height;
      }),
    );
    expect(pixels).toHaveLength(5);
    for (const value of pixels) expect(value).toBeLessThanOrEqual(4_000_000);
    expect(pixels.reduce((sum, value) => sum + value, 0)).toBeLessThanOrEqual(
      20_000_000,
    );
    await expect(page.locator('[data-page="1"] canvas')).toHaveCount(0);
  });

  test("resident canvases stay bounded and a revisited PDF restores selection and figure hover", async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await mockAI(page, []);
    await ready(page);
    const canvas = page.locator('[data-page="1"] canvas');
    expect(
      await canvas.evaluate(
        (node: HTMLCanvasElement) =>
          node.width / node.getBoundingClientRect().width,
      ),
    ).toBeLessThanOrEqual(1.51);
    for (const number of [4, 7, 10, 13, 15]) await jumpTo(page, number);
    await expect(page.locator('[data-page="1"] canvas')).toHaveCount(0);
    await expect
      .poll(() => page.locator(".pdf-card canvas").count())
      .toBeLessThanOrEqual(3);
    const residentBytes = await page
      .locator(".pdf-card canvas")
      .evaluateAll((nodes) =>
        nodes.reduce((total, node) => {
          const canvas = node as HTMLCanvasElement;
          return total + canvas.width * canvas.height * 4;
        }, 0),
      );
    expect(residentBytes).toBeLessThan(24 * 1024 * 1024);
    await jumpTo(page, 1);
    await selectPassage(page);
    await page.keyboard.press("Escape");
    await jumpTo(page, 3);
    const bounds = (await page
      .locator('[data-page="3"] .pdf-canvas-wrap')
      .boundingBox())!;
    await page.mouse.move(
      bounds.x + bounds.width * 0.5,
      bounds.y + bounds.height * 0.3,
    );
    await expect(
      page.getByRole("button", { name: "Figure 1 질문하기", exact: true }),
    ).toBeVisible();
    await page
      .getByRole("button", { name: "그림 영역 선택", exact: true })
      .click();
    await page.locator(".pdf-scroll").evaluate((root) => {
      const row = root.querySelector<HTMLElement>('[data-page-row="3"]')!;
      root.scrollTo({
        top: row.offsetTop + row.offsetHeight - 130,
        behavior: "instant",
      });
    });
    await page.waitForTimeout(150);
    await expect(
      page.getByRole("textbox", { name: "페이지 번호" }),
    ).toHaveValue("3");
    expect(errors).toEqual([]);
  });

  test("offscreen translations release rich content and restore the cached page beside its original", async ({
    page,
  }) => {
    const requests: Payload[] = [];
    await mockAI(page, requests);
    await ready(page);
    await page
      .getByRole("button", { name: "1페이지 번역", exact: true })
      .click();
    const first = page.locator('[data-translation-page="1"] .markdown');
    await expect(first).toContainText("Transformer");
    await jumpTo(page, 15);
    await expect(first).toHaveCount(0);
    await page
      .getByRole("button", { name: "15페이지 번역", exact: true })
      .click();
    await expect(
      page.locator('[data-translation-page="15"] .markdown'),
    ).toContainText("Transformer");
    await jumpTo(page, 1);
    await expect(first).toContainText("Transformer");
    await expect(
      page.locator('[data-translation-page="15"] .markdown'),
    ).toHaveCount(0);
    await page
      .getByRole("button", { name: "1페이지 번역", exact: true })
      .click();
    expect(requests).toHaveLength(2);
    const original = (await page.locator('[data-page="1"]').boundingBox())!;
    const translation = (await page
      .locator('[data-translation-page="1"]')
      .boundingBox())!;
    expect(Math.abs(original.y - translation.y)).toBeLessThan(1);
    expect(Math.abs(original.height - translation.height)).toBeLessThan(1);
    expect(translation.x).toBeGreaterThanOrEqual(original.x + original.width);
  });
});

test("chat stream updates do not mutate the idle PDF subtree", async ({
  page,
}) => {
  await controlledAI(page);
  await ready(page);
  await page
    .getByRole("textbox", { name: "논문에 질문", exact: true })
    .fill("PDF는 그대로 두고 답변해 줘");
  await page.getByRole("button", { name: "질문 보내기", exact: true }).click();
  await streamEvent(page, { type: "delta", text: "첫 답변입니다." });
  await expect(page.locator(".message.assistant")).toContainText("첫 답변");
  // Let PDF text/annotation/font work settle before isolating stream updates.
  await page.waitForTimeout(500);
  await page.evaluate(() => {
    const state = window as unknown as { pdfMutations: number };
    state.pdfMutations = 0;
    new MutationObserver((records) => {
      state.pdfMutations += records.length;
    }).observe(document.querySelector(".pdf-scroll")!, {
      childList: true,
      attributes: true,
      characterData: true,
      subtree: true,
    });
  });
  for (let i = 0; i < 12; i++) {
    await streamEvent(page, { type: "delta", text: ` 이어지는 문장 ${i}.` });
    await page.waitForTimeout(110);
  }
  await expect(page.locator(".message.assistant")).toContainText(
    "이어지는 문장 11",
  );
  expect(
    await page.evaluate(
      () => (window as unknown as { pdfMutations: number }).pdfMutations,
    ),
  ).toBe(0);
  await streamEvent(page, { type: "done" });
});

test("library metadata upgrade preserves legacy PDF blobs and opens only the selected saved paper", async ({
  page,
}) => {
  await mockAI(page, []);
  const bytes = [...(await readFile("tests/fixtures/two-column.pdf"))];
  await page.goto("/icon.svg");
  await page.evaluate(async (bytes) => {
    const blob = new Blob([new Uint8Array(bytes)], { type: "application/pdf" });
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.open("lumen-library", 1);
      request.onupgradeneeded = () =>
        request.result.createObjectStore("papers", { keyPath: "id" });
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result;
        const tx = db.transaction("papers", "readwrite");
        for (const id of ["older-paper", "newer-paper"])
          tx.objectStore("papers").put({
            id,
            name: `${id}.pdf`,
            title: id,
            blob,
            size: blob.size,
            updatedAt: id === "newer-paper" ? 2 : 1,
          });
        tx.oncomplete = () => {
          db.close();
          resolve();
        };
        tx.onerror = () => reject(tx.error);
      };
    });
  }, bytes);
  await ready(page);
  await page
    .getByRole("button", { name: "내 라이브러리", exact: true })
    .click();
  const saved = page
    .locator(".library-paper")
    .filter({ hasText: /older-paper|newer-paper/ });
  await expect(saved).toHaveCount(2);
  await expect(saved.first()).toContainText("newer-paper");
  const upgraded = await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("lumen-library");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const tx = db.transaction(["papers", "paper-metadata"], "readonly");
    const read = <T>(request: IDBRequest<T>) =>
      new Promise<T>((resolve, reject) => {
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
    const [metadata, papers] = await Promise.all([
      read(tx.objectStore("paper-metadata").getAll()),
      read(tx.objectStore("papers").getAll()),
    ]);
    const version = db.version;
    db.close();
    return {
      version,
      metadata,
      bytes: await Promise.all(
        papers.map(async (paper) => [
          ...new Uint8Array(await paper.blob.arrayBuffer()),
        ]),
      ),
    };
  });
  expect(upgraded.version).toBe(2);
  expect(upgraded.metadata).toHaveLength(2);
  for (const entry of upgraded.metadata)
    expect(entry).not.toHaveProperty("blob");
  for (const blob of upgraded.bytes) expect(blob).toEqual(bytes);
  await saved.filter({ hasText: "older-paper" }).click();
  await expect(page.locator(".sidebar-paper p")).toHaveText("older-paper.pdf");
  await expect(page.locator('[data-page="1"] .textLayer')).toBeVisible();
  await expect(page.locator(".paper-page-count")).toHaveText("1페이지");
});

async function selectPassage(page: Page) {
  const text = page
    .locator('[data-page="1"] .textLayer span')
    .filter({ hasText: "The dominant sequence transduction" })
    .first();
  await text.scrollIntoViewIfNeeded();
  const box = (await text.boundingBox())!;
  await page.mouse.move(box.x + 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width - 2, box.y + box.height / 2, {
    steps: 15,
  });
  await page.mouse.up();
  await expect(
    page.getByRole("toolbar", { name: "선택한 문장 작업", exact: true }),
  ).toBeVisible();
}

async function openExplanation(page: Page) {
  await selectPassage(page);
  await page
    .getByRole("toolbar", { name: "선택한 문장 작업" })
    .getByRole("button", { name: "쉬운 설명", exact: true })
    .click();
  await expect(page.locator(".explanation-answer")).toBeVisible();
}

async function resizeExplanation(
  page: Page,
  direction: string,
  dx: number,
  dy: number,
) {
  const box = (await page
    .locator(`.floating-dialog [data-resize="${direction}"]`)
    .boundingBox())!;
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx, y + dy, { steps: 12 });
  await page.mouse.up();
}

test("renders a selectable PDF, navigable outline, and actual visual captions", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await mockAI(page, []);
  await ready(page);
  await expect(
    page.getByRole("heading", {
      name: "Attention Is All You Need",
      exact: true,
    }),
  ).toBeVisible();
  await page
    .getByRole("navigation", { name: "논문 목차" })
    .getByRole("button", { name: /Model Architecture/ })
    .click();
  await expect(page.getByRole("textbox", { name: "페이지 번호" })).toHaveValue(
    "2",
  );
  await page.getByRole("button", { name: /그림·표/ }).click();
  await expect(page.locator(".figure-index-card")).toHaveCount(9);
  await expect(
    page.locator(".figure-index-card").filter({ hasText: "Figure 1" }),
  ).toContainText("Transformer");
  await page.getByRole("button", { name: "확대", exact: true }).click();
  await expect(page.getByRole("button", { name: "110%" })).toBeVisible();
  expect(errors).toEqual([]);
});

test("dragging real PDF text opens an action popover before a non-blocking explanation", async ({
  page,
}) => {
  const requests: Payload[] = [];
  await mockAI(page, requests);
  await ready(page);
  await selectPassage(page);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(requests).toHaveLength(0);
  await page
    .getByRole("toolbar", { name: "선택한 문장 작업" })
    .getByRole("button", { name: "쉬운 설명", exact: true })
    .click();
  await expect(page.locator(".selected-passage")).toContainText(
    "dominant sequence transduction",
  );
  await expect(page.locator(".explanation-answer")).toContainText(
    "Transformer",
  );
  await expect(page.locator(".explanation-answer .katex")).toBeVisible();
  expect(requests[0].mode).toBe("explain");
  expect(requests[0].page).toBe(1);
  expect(requests[0].selection).toContain("dominant sequence transduction");
  expect(requests[0].context).not.toContain("[p. 15]");
  expect(requests[0].pageText).toContain("dominant sequence transduction");
  expect(requests[0].pageText.length).toBeLessThanOrEqual(6000);
  await expect(page.locator(".modal-backdrop")).toHaveCount(0);
  await page.getByRole("button", { name: "확대", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "110%", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("dialog", { name: "선택한 문장", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "질문하기", exact: true }).click();
  await page
    .getByRole("textbox", { name: "선택한 내용에 질문", exact: true })
    .fill("sequence transduction이 뭐야?");
  await page.getByRole("button", { name: "선택한 내용 질문 보내기" }).click();
  await expect(page.locator(".explanation-answer")).toBeVisible();
  expect(requests[1].question).toBe("sequence transduction이 뭐야?");
  expect(requests[1].history).toHaveLength(2);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("minimal reader chrome has single-line suggestions that still send their original questions", async ({
  browser,
}) => {
  const requests: Payload[] = [];
  const choices = [
    { title: "핵심 요약", prompt: "핵심 기여" },
    { title: "방법론 설명", prompt: "주요 방법론" },
    { title: "실험 결과와 한계", prompt: "실험 결과와 한계점" },
  ];
  for (const choice of choices) {
    const context = await browser.newContext();
    const page = await context.newPage();
    await mockAI(page, requests);
    await ready(page);
    await expect(page.locator(".suggestion-list > button")).toHaveCount(3);
    await expect(
      page.locator(
        ".suggestion-list small, .welcome-illustration, .welcome-tip, .assistant-heading, .context-strip, .sidebar-signoff, .answer-label",
      ),
    ).toHaveCount(0);
    await page
      .locator(".suggestion-list")
      .getByRole("button", { name: choice.title, exact: true })
      .click();
    await expect(page.locator(".message.assistant .markdown")).toBeVisible();
    expect(requests.at(-1)?.mode).toBe("chat");
    expect(requests.at(-1)?.question).toContain(choice.prompt);
    expect(requests.at(-1)?.context).toContain("[p. 1]");
    expect(requests.at(-1)?.context.length).toBeLessThanOrEqual(20000);
    expect(requests.at(-1)?.pageText).toBe("");
    await context.close();
  }
});

test("minimal modal headers keep accessible context without visible subtitles", async ({
  page,
}) => {
  const warnings: string[] = [];
  page.on("console", (message) => {
    if (
      message.text().includes("Dialog") &&
      ["warning", "error"].includes(message.type())
    )
      warnings.push(message.text());
  });
  await mockAI(page, []);
  await ready(page);
  await page
    .getByRole("button", { name: "내 라이브러리", exact: true })
    .click();
  const library = page.getByRole("dialog", { name: "라이브러리", exact: true });
  await expect(library).toBeVisible();
  await expect(
    library.locator(
      ".modal-header p, .library-paper small, .upload-zone span, .storage-note",
    ),
  ).toHaveCount(0);
  await expect(
    library.getByRole("button", { name: "PDF 추가", exact: true }),
  ).toBeVisible();
  await expect(library.locator(".library-paper").first()).toHaveAttribute(
    "title",
    /Vaswani/,
  );
  await page.getByRole("button", { name: "모달 닫기", exact: true }).click();
  await page.getByRole("button", { name: "단축키", exact: true }).click();
  const shortcuts = page.getByRole("dialog", { name: "단축키", exact: true });
  await expect(shortcuts).toBeVisible();
  await expect(shortcuts.locator(".modal-header p")).toHaveCount(0);
  await expect(shortcuts.locator(".shortcut-list kbd")).toHaveCount(8);
  await expect(shortcuts.locator(".shortcut-list")).toContainText(
    "PDF 화면 이동",
  );
  await expect(shortcuts.locator(".shortcut-list")).toContainText(
    "PDF 확대·축소",
  );
  await page.getByRole("button", { name: "모달 닫기", exact: true }).click();
  await openExplanation(page);
  const explanationDialog = page.getByRole("dialog", {
    name: "선택한 문장",
    exact: true,
  });
  await expect(explanationDialog).toHaveAccessibleDescription(
    "1페이지 · Attention Is All You Need",
  );
  await expect(
    explanationDialog.locator(
      ".modal-header p:not(.visually-hidden), .floating-dialog-hint, .answer-label, .selected-passage > span",
    ),
  ).toHaveCount(0);
  const header = (await explanationDialog
    .locator(".modal-header")
    .boundingBox())!;
  expect(header.height).toBeLessThan(65);
  await expect(
    explanationDialog.getByRole("button", {
      name: "설명 창 크기 조절",
      exact: true,
    }),
  ).toBeVisible();
  expect(warnings).toEqual([]);
});

test("minimal settings reveal details and custom models only when needed", async ({
  page,
}) => {
  await mockAI(page, []);
  await ready(page);
  await page.getByRole("button", { name: "설정", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "리더 설정", exact: true });
  await expect(
    dialog.locator(".modal-header p, .connection-card p, .settings-hint"),
  ).toHaveCount(0);
  await expect(dialog.locator("#model-input")).toHaveCount(0);
  const details = dialog.locator(".settings-details");
  await expect(details.locator("p").first()).toBeHidden();
  await details.locator("summary").focus();
  await page.keyboard.press("Enter");
  await expect(details.locator("p").first()).toBeVisible();
  await expect(details).toContainText("모델 제공자에서 실행됩니다");
  await details.locator("summary").press("Enter");
  const saveButton = (await dialog
    .getByRole("button", { name: "설정 저장", exact: true })
    .boundingBox())!;
  const dialogBox = (await dialog.boundingBox())!;
  expect(saveButton.y + saveButton.height).toBeLessThan(
    dialogBox.y + dialogBox.height,
  );
  await dialog
    .getByLabel("설정 Codex 모델", { exact: true })
    .selectOption("__custom__");
  await dialog
    .getByLabel("설정 모델 이름 직접 입력", { exact: true })
    .fill("custom-test-model");
  await dialog.getByRole("button", { name: "설정 저장", exact: true }).click();
  await expect(
    page.getByLabel("채팅 모델 이름 직접 입력", { exact: true }),
  ).toHaveValue("custom-test-model");
  await page.getByRole("button", { name: "설정", exact: true }).click();
  await expect(
    page.getByLabel("설정 모델 이름 직접 입력", { exact: true }),
  ).toHaveValue("custom-test-model");
  await page
    .getByLabel("설정 Codex 모델", { exact: true })
    .selectOption("gpt-6.1-sol");
  await expect(dialog.locator("#model-input")).toHaveCount(0);
});

test("minimal settings keep connection failures and setup instructions visible", async ({
  page,
}) => {
  await mockAI(page, []);
  await page.route("**/api/codex/status", (route) =>
    route.fulfill({
      json: {
        installed: false,
        authenticated: false,
        message: "Codex를 찾을 수 없습니다.",
      },
    }),
  );
  await ready(page);
  await page.getByRole("button", { name: "설정", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "리더 설정", exact: true });
  await expect(dialog.locator(".connection-card p")).toBeVisible();
  await expect(dialog.locator(".connection-card")).toContainText(
    "Codex를 찾을 수 없습니다.",
  );
  await expect(dialog.locator(".setup-steps")).toContainText("codex login");
  await expect(
    dialog.getByRole("button", { name: "다시 확인", exact: true }),
  ).toBeVisible();
});

test("page translation includes the page image and is cached across reloads", async ({
  page,
}) => {
  const requests: Payload[] = [];
  await mockAI(page, requests);
  await ready(page);
  await page.getByRole("button", { name: "1페이지 번역", exact: true }).click();
  await expect(page.getByText("번역 완료", { exact: true })).toBeVisible();
  await expect(page.locator(".translation-scroll .markdown")).toContainText(
    "어텐션만 있으면 됩니다",
  );
  expect(requests[0].mode).toBe("translate");
  const original = await page.locator('[data-page="1"]').boundingBox();
  const translation = await page
    .locator('[data-translation-page="1"]')
    .boundingBox();
  expect(translation!.x).toBeGreaterThanOrEqual(original!.x + original!.width);
  expect(Math.abs(translation!.y - original!.y)).toBeLessThan(2);
  expect(Math.abs(translation!.width - original!.width)).toBeLessThan(1);
  expect(Math.abs(translation!.height - original!.height)).toBeLessThan(1);
  const originalCanvas = await page
    .locator('[data-page="1"] .pdf-canvas-wrap')
    .boundingBox();
  const translationCanvas = await page
    .locator('[data-translation-page="1"] .translation-canvas')
    .boundingBox();
  expect(Math.abs(translationCanvas!.y - originalCanvas!.y)).toBeLessThan(1);
  expect(
    Math.abs(translationCanvas!.height - originalCanvas!.height),
  ).toBeLessThan(1);
  await expect(page.locator(".translation-paper h2").first()).toHaveCSS(
    "text-align",
    "center",
  );
  await expect(page.locator(".translation-paper .katex-display")).toBeVisible();
  await expect(page.locator(".translation-paper table")).toContainText(
    "28.4 BLEU",
  );
  expect(
    await page
      .locator(".translation-scroll")
      .first()
      .evaluate((e) => parseFloat(getComputedStyle(e).paddingLeft)),
  ).toBeGreaterThan(60);
  await expect(
    page.locator(".translation-scroll .translation-page-status"),
  ).toHaveCount(0);
  await expect(
    page.locator(".assistant-panel [data-translation-page]"),
  ).toHaveCount(0);
  await page.getByRole("button", { name: "AI 패널 토글", exact: true }).click();
  await expect(
    page.getByRole("complementary", { name: "AI 도우미" }),
  ).toBeVisible();
  await expect(
    page.locator('[data-translation-page="1"] .markdown'),
  ).toBeVisible();
  expect(requests[0].pageText).toContain("Abstract");
  expect(requests[0].pageText).not.toMatch(
    /Equal contribution|Work performed|avaswani@|arXiv:|Conference on/,
  );
  expect(requests[0].context).toBe("");
  expect(requests[0].translationContext?.previousPage).toBeUndefined();
  expect(requests[0].translationContext?.nextPage?.page).toBe(2);
  expect(requests[0].translationContext?.nextPage?.text).toMatch(
    /^transduction problems such as language modeling and machine translation/,
  );
  expect(requests[0].image).toMatch(/^data:image\/jpeg;base64,/);
  expect(
    Buffer.from(requests[0].image!.split(",")[1], "base64").byteLength,
  ).toBeGreaterThan(5000);
  await expect
    .poll(() =>
      savedSession(page).then(session => JSON.stringify(session)),
    )
    .toContain("어텐션만 있으면 됩니다");
  await ready(page);
  await page.getByRole("button", { name: "1페이지 번역", exact: true }).click();
  await expect(page.getByText("번역 완료", { exact: true })).toBeVisible();
  expect(requests).toHaveLength(1);
});

test("page translations send clean adjacent context and display a complete boundary sentence", async ({
  page,
}) => {
  await mockAI(page, []);
  const requests: Payload[] = [];
  const completeSentence =
    "순환 신경망은 시퀀스 모델링과 기계 번역의 주요 접근법으로 자리 잡았습니다 [35].";
  await page.route("**/api/codex", (route) => {
    requests.push(route.request().postDataJSON() as Payload);
    return route.fulfill({
      contentType: "application/x-ndjson",
      body:
        JSON.stringify({
          type: "answer",
          text: `## 서론\n\n${completeSentence}`,
        }) +
        "\n" +
        JSON.stringify({ type: "done" }) +
        "\n",
    });
  });
  await ready(page);
  await page
    .getByLabel("PDF 파일 선택", { exact: true })
    .setInputFiles("tests/fixtures/page-boundary.pdf");
  await expect(page.locator(".sidebar-paper p")).toHaveText(
    "page-boundary.pdf",
  );
  await expect(
    page.getByRole("button", { name: "1페이지 번역", exact: true }),
  ).toBeEnabled();
  await page.getByRole("button", { name: "1페이지 번역", exact: true }).click();
  await expect(
    page.locator('[data-translation-page="1"] .markdown'),
  ).toContainText(completeSentence);
  const first = requests[0];
  expect(first.pageText).toContain("Abstract");
  expect(first.pageText).toMatch(/approaches in sequence$/);
  expect(first.pageText).not.toMatch(
    /HEADER|Author|example.com|footnote|Copyright/,
  );
  expect(first.translationContext?.previousPage).toBeUndefined();
  expect(first.translationContext?.nextPage?.page).toBe(2);
  expect(first.translationContext?.nextPage?.text).toMatch(
    /^modeling and machine translation \[35\]\./,
  );
  expect(first.translationContext?.nextPage?.text).not.toMatch(
    /HEADER|footnote|Copyright|unrelated experiments/,
  );
  await page.getByRole("textbox", { name: "페이지 번호" }).fill("2");
  await page.getByRole("textbox", { name: "페이지 번호" }).press("Enter");
  await page.locator('[data-page="2"] .page-toolbar').scrollIntoViewIfNeeded();
  await page.getByRole("button", { name: "2페이지 번역", exact: true }).click();
  await expect(
    page.locator('[data-translation-page="2"] .markdown'),
  ).toContainText(completeSentence);
  expect(requests[1].translationContext?.previousPage?.page).toBe(1);
  expect(requests[1].translationContext?.previousPage?.text).toMatch(
    /approaches in sequence$/,
  );
  expect(requests[1].translationContext?.nextPage?.page).toBe(3);
});

test("legacy translations remain readable and update on explicit translation without losing other saved data", async ({
  page,
}) => {
  await page.addInitScript(() => {
    if (!localStorage.getItem("lumen-session:demo-attention"))
      localStorage.setItem(
        "lumen-session:demo-attention",
        JSON.stringify({
          messages: [
            { id: "existing-chat", role: "user", text: "보관된 질문", page: 1 },
          ],
          notes: [
            {
              id: "existing-note",
              text: "보관된 연구 노트",
              page: 1,
              createdAt: 1,
            },
          ],
          translations: {
            1: "## 보관된 예전 번역\n\n각주와 헤더가 포함된 예전 응답입니다.",
            2: "다른 페이지의 예전 번역",
          },
          bookmarked: true,
          page: 1,
        }),
      );
  });
  const requests: Payload[] = [];
  await mockAI(page, requests);
  await ready(page);
  await page
    .getByRole("button", { name: "원문·번역 비교 토글", exact: true })
    .click();
  const firstPage = page.locator('[data-translation-page="1"]');
  await expect(firstPage.getByText("이전 번역", { exact: true })).toBeVisible();
  await expect(firstPage.locator(".markdown")).toContainText(
    "보관된 예전 번역",
  );
  expect(requests).toHaveLength(0);
  await page.getByRole("button", { name: "1페이지 번역", exact: true }).click();
  await expect(firstPage.getByText("번역 완료", { exact: true })).toBeVisible();
  await expect(firstPage.locator(".markdown")).toContainText(
    "어텐션만 있으면 됩니다",
  );
  await expect
    .poll(() =>
      savedSession(page).then(session => session.translationVersions?.[1]),
    )
    .toBe(4);
  const session = await savedSession(page);
  expect(session.notes![0].text).toBe("보관된 연구 노트");
  expect(session.messages![0].text).toBe("보관된 질문");
  expect(session.translations![2]).toBe("다른 페이지의 예전 번역");
  expect(session.bookmarked).toBe(true);
  await ready(page);
  await page.getByRole("button", { name: "1페이지 번역", exact: true }).click();
  await expect(page.getByText("번역 완료", { exact: true })).toBeVisible();
  expect(requests).toHaveLength(1);
});

test("selection question waits for input and selected text translation stays scoped", async ({
  page,
}) => {
  const requests: Payload[] = [];
  await mockAI(page, requests);
  await ready(page);
  await selectPassage(page);
  await page
    .getByRole("toolbar", { name: "선택한 문장 작업" })
    .getByRole("button", { name: "질문하기", exact: true })
    .click();
  await expect(
    page.getByRole("dialog", { name: "선택한 문장", exact: true }),
  ).toBeVisible();
  expect(requests).toHaveLength(0);
  await page
    .getByRole("textbox", { name: "선택한 내용에 질문", exact: true })
    .fill("transduction이 뭐야?");
  await page.getByRole("button", { name: "선택한 내용 질문 보내기" }).click();
  await expect(page.locator(".explanation-answer")).toBeVisible();
  expect(requests[0].mode).toBe("chat");
  expect(requests[0].context).not.toContain("[p. 15]");
  await page.getByRole("button", { name: "모달 닫기" }).click();
  await selectPassage(page);
  await page
    .getByRole("toolbar", { name: "선택한 문장 작업" })
    .getByRole("button", { name: "번역", exact: true })
    .click();
  await expect(page.locator(".explanation-answer")).toContainText(
    "어텐션만 있으면 됩니다",
  );
  expect(requests[1].mode).toBe("chat");
  expect(requests[1].question).toContain("선택한 문장만");
  expect(requests[1].image).toBeUndefined();
  expect(requests[1].context).toBe("");
  expect(requests[1].pageText.length).toBeLessThanOrEqual(2000);
  await expect(page.locator("[data-translation-page]")).toHaveCount(0);
});

test("translation comparison preserves a later page and scrolls horizontally on mobile", async ({
  page,
}) => {
  await mockAI(page, []);
  await ready(page);
  await page.getByRole("textbox", { name: "페이지 번호" }).fill("6");
  await page.getByRole("textbox", { name: "페이지 번호" }).press("Enter");
  await page.locator('[data-page="6"] .page-toolbar').scrollIntoViewIfNeeded();
  await page.getByRole("button", { name: "6페이지 번역", exact: true }).click();
  await expect(
    page.locator('[data-translation-page="6"] .markdown'),
  ).toBeVisible();
  await expect(page.getByRole("textbox", { name: "페이지 번호" })).toHaveValue(
    "6",
  );
  const origin = await page.locator('[data-page="6"]').boundingBox(),
    root = await page.locator(".pdf-scroll").boundingBox();
  expect(Math.abs(origin!.y - root!.y - 24)).toBeLessThan(5);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole("textbox", { name: "페이지 번호" })).toHaveValue(
    "6",
  );
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    390,
  );
  await expect(page.locator('[data-translation-page="6"]')).toHaveCSS(
    "width",
    "300px",
  );
  await page.locator(".pdf-scroll").evaluate((e) => {
    e.scrollTo({ left: e.scrollWidth - e.clientWidth, behavior: "instant" });
  });
  const translation = await page
    .locator('[data-translation-page="6"]')
    .boundingBox();
  expect(translation!.x).toBeGreaterThanOrEqual(0);
  expect(translation!.x + translation!.width).toBeLessThanOrEqual(390);
  const mobileOriginal = await page.locator('[data-page="6"]').boundingBox();
  expect(translation!.x).toBeGreaterThanOrEqual(
    mobileOriginal!.x + mobileOriginal!.width,
  );
  expect(Math.abs(translation!.y - mobileOriginal!.y)).toBeLessThan(1);
});

test("long translations stay in the matching paper frame and scale with PDF zoom", async ({
  page,
}) => {
  await mockAI(page, []);
  const longText =
    "# 긴 논문 번역\n\n" +
    Array.from(
      { length: 80 },
      (_, i) =>
        `문단 ${i + 1}. 원문의 내용을 한국어로 옮긴 긴 문단입니다. 이 번역은 원문 오른쪽의 같은 크기 페이지 안에 표시되며 문단과 수식을 읽을 수 있습니다.`,
    ).join("\n\n") +
    "\n\n마지막 번역 문단입니다.";
  await page.route("**/api/codex", (route) =>
    route.fulfill({
      contentType: "application/x-ndjson",
      body:
        JSON.stringify({ type: "answer", text: longText }) +
        "\n" +
        JSON.stringify({ type: "done" }) +
        "\n",
    }),
  );
  await ready(page);
  await page.getByRole("button", { name: "1페이지 번역", exact: true }).click();
  await expect(page.getByText("번역 완료", { exact: true })).toBeVisible();
  const scroll = page.locator(
    '[data-translation-page="1"] .translation-scroll',
  );
  expect(await scroll.evaluate((e) => e.scrollHeight > e.clientHeight)).toBe(
    true,
  );
  const rowTwoBefore = await page.locator('[data-page="2"]').boundingBox();
  await scroll.evaluate((e) =>
    e.scrollTo({ top: e.scrollHeight, behavior: "instant" }),
  );
  await expect(
    scroll.getByText("마지막 번역 문단입니다.", { exact: true }),
  ).toBeInViewport();
  const rowTwoAfter = await page.locator('[data-page="2"]').boundingBox();
  expect(rowTwoAfter!.y).toBe(rowTwoBefore!.y);
  const fontBefore = await scroll
    .locator(".markdown")
    .evaluate((e) => parseFloat(getComputedStyle(e).fontSize));
  await page.getByRole("button", { name: "확대", exact: true }).click();
  await expect
    .poll(() =>
      scroll
        .locator(".markdown")
        .evaluate((e) => parseFloat(getComputedStyle(e).fontSize)),
    )
    .toBeGreaterThan(fontBefore * 1.05);
  const original = await page.locator('[data-page="1"]').boundingBox();
  const translation = await page
    .locator('[data-translation-page="1"]')
    .boundingBox();
  expect(Math.abs(translation!.height - original!.height)).toBeLessThan(1);
  expect(Math.abs(translation!.y - original!.y)).toBeLessThan(1);
});

test("a two-column PDF gets a two-column Korean paper beside the original", async ({
  page,
}) => {
  await mockAI(page, []);
  await ready(page);
  await page
    .getByLabel("PDF 파일 선택", { exact: true })
    .setInputFiles("tests/fixtures/two-column.pdf");
  await expect(page.locator(".sidebar-paper p")).toHaveText("two-column.pdf");
  await expect(
    page.getByRole("button", { name: "1페이지 번역", exact: true }),
  ).toBeEnabled();
  await page.getByRole("button", { name: "1페이지 번역", exact: true }).click();
  const paper = page.locator('[data-translation-page="1"] .translation-paper');
  await expect(paper).toHaveAttribute("data-columns", "2");
  await expect(paper.locator(".markdown")).toHaveCSS("column-count", "2");
  await expect(paper.locator("h2").first()).toHaveCSS("column-span", "all");
  const original = await page.locator('[data-page="1"]').boundingBox();
  const translation = await page
    .locator('[data-translation-page="1"]')
    .boundingBox();
  expect(translation!.x).toBeGreaterThanOrEqual(original!.x + original!.width);
  expect(Math.abs(translation!.height - original!.height)).toBeLessThan(1);
});

test("translation width drags independently without repainting the PDF and persists with reset", async ({
  page,
}) => {
  const requests: Payload[] = [];
  await mockAI(page, requests);
  await ready(page);
  await page.getByRole("button", { name: "1페이지 번역", exact: true }).click();
  await expect(page.getByText("번역 완료", { exact: true })).toBeVisible();
  const original = page.locator('[data-page="1"]');
  const translation = page.locator('[data-translation-page="1"]');
  const before = (await translation.boundingBox())!;
  const originalBefore = (await original.boundingBox())!;
  const fontBefore = await translation
    .locator(".markdown")
    .evaluate((e) => getComputedStyle(e).fontSize);
  await original.evaluate((element) => {
    const state = window as typeof window & {
      widthPdfChanges: number;
      widthPdfCanvas: Element | null;
      widthPdfObserver: MutationObserver;
    };
    state.widthPdfChanges = 0;
    state.widthPdfCanvas = element.querySelector("canvas");
    state.widthPdfObserver = new MutationObserver((events) => {
      state.widthPdfChanges += events.length;
    });
    state.widthPdfObserver.observe(element, {
      attributes: true,
      childList: true,
      subtree: true,
    });
  });
  const handle = page.getByRole("separator", {
    name: "1페이지 번역 너비 조절",
    exact: true,
  });
  const box = (await handle.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 - 96, box.y + box.height / 2, {
    steps: 8,
  });
  await expect
    .poll(async () => (await translation.boundingBox())!.width)
    .toBeCloseTo(before.width - 96, 0);
  expect(
    await page.evaluate(() => localStorage.getItem("lumen-translation-width")),
  ).toBeNull();
  await page.mouse.up();
  const saved = await page.evaluate(() =>
    Number(localStorage.getItem("lumen-translation-width")),
  );
  expect(saved).toBeGreaterThan(0.65);
  expect(saved).toBeLessThan(1);
  const originalAfter = (await original.boundingBox())!;
  expect(originalAfter.x).toBeCloseTo(originalBefore.x, 1);
  expect(originalAfter.width).toBeCloseTo(originalBefore.width, 1);
  expect(originalAfter.height).toBeCloseTo(originalBefore.height, 1);
  expect((await translation.boundingBox())!.height).toBeCloseTo(
    originalAfter.height,
    1,
  );
  expect(
    await translation
      .locator(".markdown")
      .evaluate((e) => getComputedStyle(e).fontSize),
  ).toBe(fontBefore);
  expect(
    await original.evaluate((element) => {
      const state = window as typeof window & {
        widthPdfChanges: number;
        widthPdfCanvas: Element | null;
        widthPdfObserver: MutationObserver;
      };
      state.widthPdfObserver.disconnect();
      return {
        changes: state.widthPdfChanges,
        sameCanvas: state.widthPdfCanvas === element.querySelector("canvas"),
      };
    }),
  ).toEqual({ changes: 0, sameCanvas: true });
  await page.reload();
  await expect(
    page.getByRole("button", { name: "1페이지 번역", exact: true }),
  ).toBeEnabled();
  await page.getByRole("button", { name: "1페이지 번역", exact: true }).click();
  await expect(page.getByText("번역 완료", { exact: true })).toBeVisible();
  await expect
    .poll(
      async () =>
        (await translation.boundingBox())!.width /
        (await original.boundingBox())!.width,
    )
    .toBeCloseTo(saved, 2);
  expect(requests).toHaveLength(1);
  await handle.dblclick();
  await expect
    .poll(async () => (await translation.boundingBox())!.width)
    .toBeCloseTo((await original.boundingBox())!.width, 0);
  expect(
    await page.evaluate(() => localStorage.getItem("lumen-translation-width")),
  ).toBe("1");
});

test("translation width supports keyboard bounds and Escape cancels an active drag", async ({
  page,
}) => {
  await mockAI(page, []);
  await ready(page);
  await page.getByRole("button", { name: "1페이지 번역", exact: true }).click();
  await expect(page.getByText("번역 완료", { exact: true })).toBeVisible();
  const translation = page.locator('[data-translation-page="1"]');
  const handle = page.getByRole("separator", {
    name: "1페이지 번역 너비 조절",
    exact: true,
  });
  const before = (await translation.boundingBox())!;
  const box = (await handle.boundingBox())!;
  await page.mouse.move(box.x + 5, box.y + 150);
  await page.mouse.down();
  await page.mouse.move(box.x - 80, box.y + 150);
  await expect
    .poll(async () => (await translation.boundingBox())!.width)
    .toBeLessThan(before.width - 70);
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await expect
    .poll(async () => (await translation.boundingBox())!.width)
    .toBeCloseTo(before.width, 0);
  await expect(translation).toBeVisible();
  await handle.press("Shift+ArrowRight");
  await expect
    .poll(async () => (await translation.boundingBox())!.width)
    .toBeCloseTo(before.width + 32, 0);
  await handle.press("End");
  await expect(handle).toHaveAttribute("aria-valuenow", "250");
  await handle.press("ArrowRight");
  await expect(handle).toHaveAttribute("aria-valuenow", "250");
  await handle.press("Home");
  for (let i = 0; i < 8; i++) await handle.press("Shift+ArrowLeft");
  await expect(handle).toHaveAttribute("aria-valuenow", "65");
  await handle.press("Home");
  await expect(handle).toHaveAttribute("aria-valuenow", "100");
});

test("translated pages embed unchanged figures and tables with Korean captions, no reconstructed table, and restore on revisit", async ({
  page,
}) => {
  const requests: Payload[] = [];
  await mockAI(page, []);
  await page.route("**/api/codex", (route) => {
    const payload = route.request().postDataJSON() as Payload;
    requests.push(payload);
    const visual = payload.translationVisuals![0];
    const text = visual.label.startsWith("Table")
      ? `## 계산 복잡도\n\n${visual.label}: 계층별 복잡도와 순차 연산을 비교합니다.\n\n| 재작성하면 안 되는 표 | 값 |\n|---|---|\n| 한국어로 바뀐 셀 | 999 |\n\n본문은 한국어로 번역합니다.`
      : `[[LUMEN_VISUAL:${visual.id}]]\n\n${visual.label}: Transformer 모델의 원본 구조를 보여 줍니다.\n\n### 본문\n\n본문은 한국어로 번역합니다.`;
    return route.fulfill({
      contentType: "application/x-ndjson",
      body:
        JSON.stringify({ type: "answer", text }) +
        "\n" +
        JSON.stringify({ type: "done" }) +
        "\n",
    });
  });
  await ready(page);
  for (const number of [3, 6]) {
    await page
      .getByRole("textbox", { name: "페이지 번호", exact: true })
      .fill(String(number));
    await page
      .getByRole("textbox", { name: "페이지 번호", exact: true })
      .press("Enter");
    await page
      .getByRole("button", { name: `${number}페이지 번역`, exact: true })
      .click();
    const translation = page.locator(`[data-translation-page="${number}"]`);
    const visual = translation.locator("[data-translation-visual]");
    await expect(visual).toHaveAttribute("data-visual-status", "ready");
    expect(
      await visual.locator("canvas").evaluate((element) => {
        const canvas = element as HTMLCanvasElement;
        const pixels = canvas
          .getContext("2d")!
          .getImageData(0, 0, canvas.width, canvas.height).data;
        let colored = 0;
        for (let i = 0; i < pixels.length; i += 4)
          if (pixels[i] < 230 || pixels[i + 1] < 230 || pixels[i + 2] < 230)
            colored++;
        return {
          width: canvas.width,
          height: canvas.height,
          colored: colored / (pixels.length / 4),
        };
      }),
    ).toMatchObject({
      width: expect.any(Number),
      height: expect.any(Number),
      colored: expect.any(Number),
    });
    expect(
      await visual
        .locator("canvas")
        .evaluate((element) => (element as HTMLCanvasElement).width),
    ).toBeGreaterThan(200);
    expect(
      await visual.locator("canvas").evaluate((element) => {
        const canvas = element as HTMLCanvasElement,
          data = canvas
            .getContext("2d")!
            .getImageData(0, 0, canvas.width, canvas.height).data;
        return Array.from(data).some((value, i) => i % 4 !== 3 && value < 100);
      }),
    ).toBe(true);
    await expect(translation.locator(".markdown")).toContainText(
      number === 3 ? "원본 구조" : "계층별 복잡도",
    );
    await expect(translation.locator(".markdown table")).toHaveCount(0);
    expect(
      await visual.evaluate(
        (element, number) =>
          number === 3
            ? element.closest("p")?.nextElementSibling?.textContent
            : element.closest("p")?.previousElementSibling?.textContent,
        number,
      ),
    ).toContain(number === 3 ? "Figure 1" : "Table 1");
    expect(requests.at(-1)!.pageText).toContain(
      `[[LUMEN_VISUAL:${requests.at(-1)!.translationVisuals![0].id}]]`,
    );
    expect(requests.at(-1)!.translationVisuals![0].caption).toMatch(
      /^(Figure|Table) 1:/,
    );
  }
  expect(requests[1].pageText).not.toContain("Layer Type");
  expect(requests[1].pageText).not.toContain("Sequential Operations");
  await page
    .getByRole("textbox", { name: "페이지 번호", exact: true })
    .fill("13");
  await page
    .getByRole("textbox", { name: "페이지 번호", exact: true })
    .press("Enter");
  await expect(page.locator('[data-translation-page="3"] canvas')).toHaveCount(
    0,
  );
  await page
    .getByRole("textbox", { name: "페이지 번호", exact: true })
    .fill("3");
  await page
    .getByRole("textbox", { name: "페이지 번호", exact: true })
    .press("Enter");
  await expect(
    page.locator('[data-translation-visual="3-figure-1"]'),
  ).toHaveAttribute("data-visual-status", "ready");
  expect(requests).toHaveLength(2);
  await page.reload();
  await expect(
    page.getByRole("button", { name: "3페이지 번역", exact: true }),
  ).toBeEnabled();
  await page.getByRole("button", { name: "3페이지 번역", exact: true }).click();
  await expect(
    page.locator('[data-translation-visual="3-figure-1"]'),
  ).toHaveAttribute("data-visual-status", "ready");
  expect(requests).toHaveLength(2);
});

test("streaming visual markers keep one crop canvas across deltas and resize, with no remote image fetch", async ({
  page,
}) => {
  const remote: string[] = [];
  page.on("request", (request) => {
    if (request.url().startsWith("https://evil.example"))
      remote.push(request.url());
  });
  await controlledAI(page);
  await ready(page);
  await page
    .getByRole("textbox", { name: "페이지 번호", exact: true })
    .fill("3");
  await page
    .getByRole("textbox", { name: "페이지 번호", exact: true })
    .press("Enter");
  await page.getByRole("button", { name: "3페이지 번역", exact: true }).click();
  await streamEvent(page, {
    type: "delta",
    text: "[[LUMEN_VISUAL:3-figure-1]]\n\n",
  });
  const visual = page.locator('[data-translation-visual="3-figure-1"]');
  await expect(visual).toHaveAttribute("data-visual-status", "ready");
  await visual.locator("canvas").evaluate((element) => {
    (
      window as typeof window & { streamVisualCanvas: Element }
    ).streamVisualCanvas = element;
  });
  const pixels = await visual
    .locator("canvas")
    .evaluate((element) => (element as HTMLCanvasElement).toDataURL());
  await streamEvent(page, {
    type: "delta",
    text: "Figure 1: 원본 구조의 한국어 캡션입니다.\n\n![bad](https://evil.example/private.png)\n\n[[LUMEN_VISUAL:unknown]]\n\n본문이 스트리밍됩니다.",
  });
  await expect(
    page.locator('[data-translation-page="3"] .markdown'),
  ).toContainText("본문이 스트리밍");
  await page
    .getByRole("separator", { name: "3페이지 번역 너비 조절", exact: true })
    .press("Shift+ArrowLeft");
  expect(
    await visual
      .locator("canvas")
      .evaluate(
        (element) =>
          (window as typeof window & { streamVisualCanvas: Element })
            .streamVisualCanvas === element,
      ),
  ).toBe(true);
  expect(
    await visual
      .locator("canvas")
      .evaluate((element) => (element as HTMLCanvasElement).toDataURL()),
  ).toBe(pixels);
  expect(remote).toEqual([]);
  await page
    .getByRole("button", { name: "3페이지 번역 중단", exact: true })
    .click();
  await expect(visual).toHaveAttribute("data-visual-status", "ready");
  expect(
    await savedSession(page).then(session => session.translations?.[3]),
  ).toBeUndefined();
  await page
    .locator('[data-translation-page="3"]')
    .getByRole("button", { name: "번역 비교 닫기", exact: true })
    .click();
  await expect(page.locator("[data-translation-visual]")).toHaveCount(0);
});

test("floating explanation can move, collapse, and keep PDF and chat interactive", async ({
  page,
}) => {
  await mockAI(page, []);
  await ready(page);
  await selectPassage(page);
  await page
    .getByRole("toolbar", { name: "선택한 문장 작업" })
    .getByRole("button", { name: "쉬운 설명", exact: true })
    .click();
  await expect(page.locator(".explanation-answer")).toBeVisible();
  const header = await page
    .locator(".floating-dialog .modal-header")
    .boundingBox();
  const before = await page.locator(".floating-dialog").boundingBox();
  await page.mouse.move(header!.x + 100, header!.y + 25);
  await page.mouse.down();
  await page.mouse.move(header!.x - 120, header!.y - 90, { steps: 10 });
  await page.mouse.up();
  const after = await page.locator(".floating-dialog").boundingBox();
  expect(after!.x).toBeLessThan(before!.x);
  await page.getByRole("button", { name: "설명 창 접기" }).click();
  await expect(page.locator(".explanation-body")).toBeHidden();
  await page.getByRole("button", { name: "확대", exact: true }).click();
  await page.getByRole("button", { name: "설명 창 펼치기" }).click();
  await expect(page.locator(".explanation-answer")).toContainText(
    "Transformer",
  );
  await page
    .getByRole("textbox", { name: "논문에 질문", exact: true })
    .fill("읽기를 이어 갑니다");
  await expect(
    page.getByRole("dialog", { name: "선택한 문장", exact: true }),
  ).toBeVisible();
});

test("floating explanation resizes from all eight edges and corners and keeps its expanded size", async ({
  page,
}) => {
  await mockAI(page, []);
  await ready(page);
  await openExplanation(page);
  const dialog = page.locator(".floating-dialog");
  const initial = (await dialog.boundingBox())!;
  await resizeExplanation(page, "nw", -160, -100);
  const enlarged = (await dialog.boundingBox())!;
  expect(enlarged.width).toBeCloseTo(initial.width + 160, 0);
  expect(enlarged.height).toBeCloseTo(initial.height + 100, 0);
  expect(enlarged.x + enlarged.width).toBeCloseTo(initial.x + initial.width, 0);
  expect(enlarged.y + enlarged.height).toBeCloseTo(
    initial.y + initial.height,
    0,
  );
  for (const direction of ["n", "ne", "e", "se", "s", "sw", "w", "nw"]) {
    const before = (await dialog.boundingBox())!;
    const horizontal = direction.includes("e") || direction.includes("w");
    const vertical = direction.includes("n") || direction.includes("s");
    await resizeExplanation(
      page,
      direction,
      direction.includes("w") ? 16 : direction.includes("e") ? -16 : 0,
      direction.includes("n") ? 14 : direction.includes("s") ? -14 : 0,
    );
    const after = (await dialog.boundingBox())!;
    expect(after.width).toBeCloseTo(before.width - (horizontal ? 16 : 0), 0);
    expect(after.height).toBeCloseTo(before.height - (vertical ? 14 : 0), 0);
  }
  const expanded = (await dialog.boundingBox())!;
  await page.getByRole("button", { name: "설명 창 접기" }).click();
  await expect(page.locator(".explanation-body")).toBeHidden();
  await expect(
    page.getByRole("button", { name: "설명 창 크기 조절", exact: true }),
  ).toBeHidden();
  expect((await dialog.boundingBox())!.height).toBeLessThan(
    expanded.height / 2,
  );
  await page.getByRole("button", { name: "설명 창 펼치기" }).click();
  const restored = (await dialog.boundingBox())!;
  expect(restored.width).toBeCloseTo(expanded.width, 0);
  expect(restored.height).toBeCloseTo(expanded.height, 0);
  await expect(page.locator(".explanation-answer .katex")).toBeVisible();
  await page
    .getByRole("textbox", { name: "선택한 내용에 질문", exact: true })
    .fill("이 크기에서 계속 질문하기");
  await expect(dialog).toHaveAttribute("data-resized", "true");
  expect((await dialog.boundingBox())!.width).toBeCloseTo(expanded.width, 0);
});

test("floating explanation drag uses a live transform without per-move layout reads", async ({
  page,
}) => {
  await mockAI(page, []);
  await page.route("**/api/codex", (route) =>
    route.fulfill({
      contentType: "application/x-ndjson",
      body:
        JSON.stringify({
          type: "answer",
          text: Array.from({ length: 40 }, () => explanation).join("\n\n"),
        }) +
        "\n" +
        JSON.stringify({ type: "done" }) +
        "\n",
    }),
  );
  await ready(page);
  await openExplanation(page);
  await expect(page.locator(".explanation-answer .katex")).toHaveCount(40);
  const dialog = page.locator(".floating-dialog");
  const before = (await dialog.boundingBox())!;
  const header = (await dialog.locator(".modal-header").boundingBox())!;
  await page.mouse.move(header.x + 100, header.y + 30);
  await page.mouse.down();
  // Instrument only the dialog's measurement method, after the start measurement.
  await dialog.evaluate((element) => {
    const node = element as HTMLDivElement & { layoutReads: number };
    node.layoutReads = 0;
    const measure = node.getBoundingClientRect.bind(node);
    node.getBoundingClientRect = () => {
      node.layoutReads += 1;
      return measure();
    };
  });
  await page.mouse.move(header.x - 100, header.y - 50, { steps: 40 });
  await page
    .getByRole("textbox", { name: "논문에 질문", exact: true })
    .fill("배경 채팅도 유지");
  const live = await dialog.evaluate(async (element) => {
    await new Promise(requestAnimationFrame);
    const node = element as HTMLDivElement & { layoutReads: number };
    const transform = new DOMMatrix(getComputedStyle(node).transform);
    return {
      reads: node.layoutReads,
      x: transform.m41,
      y: transform.m42,
      left: parseFloat(node.style.left),
      top: parseFloat(node.style.top),
      gesture: node.dataset.gesture,
    };
  });
  expect(live.gesture).toBe("drag");
  expect(live.reads).toBe(0);
  expect(live.left).toBeCloseTo(before.x, 0);
  expect(live.top).toBeCloseTo(before.y, 0);
  expect(live.x).toBeCloseTo(-200, 0);
  expect(live.y).toBeCloseTo(-80, 0);
  await page.mouse.up();
  const after = (await dialog.boundingBox())!;
  expect(after.x).toBeCloseTo(before.x - 200, 0);
  expect(after.y).toBeCloseTo(before.y - 80, 0);
  await expect(dialog).toHaveCSS("transform", "none");
  await expect(dialog).not.toHaveAttribute("data-gesture");
});

test("floating explanation keyboard resizing respects bounds and a smaller viewport", async ({
  page,
}) => {
  await mockAI(page, []);
  await ready(page);
  await openExplanation(page);
  const dialog = page.locator(".floating-dialog");
  const handle = page.getByRole("button", {
    name: "설명 창 크기 조절",
    exact: true,
  });
  await handle.focus();
  const initial = (await dialog.boundingBox())!;
  await handle.press("ArrowLeft");
  expect((await dialog.boundingBox())!.width).toBeCloseTo(initial.width - 8, 0);
  await handle.press("Shift+ArrowUp");
  expect((await dialog.boundingBox())!.height).toBeCloseTo(
    initial.height - 32,
    0,
  );
  await handle.evaluate((element) => {
    for (const key of ["ArrowLeft", "ArrowUp"]) {
      for (let i = 0; i < 40; i++)
        element.dispatchEvent(
          new KeyboardEvent("keydown", { key, shiftKey: true, bubbles: true }),
        );
    }
  });
  const minimum = (await dialog.boundingBox())!;
  expect(minimum.width).toBeCloseTo(340, 0);
  expect(minimum.height).toBeCloseTo(280, 0);
  const composer = (await page.locator(".modal-composer").boundingBox())!;
  expect(composer.y + composer.height).toBeLessThan(minimum.y + minimum.height);
  await handle.evaluate((element) => {
    for (const key of ["ArrowRight", "ArrowDown"]) {
      for (let i = 0; i < 50; i++)
        element.dispatchEvent(
          new KeyboardEvent("keydown", { key, shiftKey: true, bubbles: true }),
        );
    }
  });
  const maximum = (await dialog.boundingBox())!;
  expect(maximum.x + maximum.width).toBeLessThanOrEqual(1432);
  expect(maximum.y + maximum.height).toBeLessThanOrEqual(992);
  await page.setViewportSize({ width: 375, height: 667 });
  const mobile = (await dialog.boundingBox())!;
  expect(mobile.x).toBeGreaterThanOrEqual(8);
  expect(mobile.y).toBeGreaterThanOrEqual(8);
  expect(mobile.x + mobile.width).toBeLessThanOrEqual(367);
  expect(mobile.y + mobile.height).toBeLessThanOrEqual(659);
  await expect(
    page.getByRole("button", { name: "모달 닫기", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "설명 창 접기" }).click();
  await page.getByRole("button", { name: "설명 창 펼치기" }).click();
  expect((await dialog.boundingBox())!.height).toBeCloseTo(mobile.height, 0);
});

test("floating explanation keeps dragging through an answer update and releases cancelled gestures", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await mockAI(page, []);
  let deliver!: () => void;
  const response = new Promise<void>((resolve) => {
    deliver = resolve;
  });
  await page.route("**/api/codex", async (route) => {
    await response;
    await route.fulfill({
      contentType: "application/x-ndjson",
      body:
        JSON.stringify({ type: "answer", text: explanation }) +
        "\n" +
        JSON.stringify({ type: "done" }) +
        "\n",
    });
  });
  await ready(page);
  await selectPassage(page);
  await page
    .getByRole("toolbar", { name: "선택한 문장 작업" })
    .getByRole("button", { name: "쉬운 설명", exact: true })
    .click();
  await expect(page.locator(".modal-thinking")).toBeVisible();
  const dialog = page.locator(".floating-dialog");
  const initial = (await dialog.boundingBox())!;
  const header = (await dialog.locator(".modal-header").boundingBox())!;
  await page.mouse.move(header.x + 100, header.y + 30);
  await page.mouse.down();
  await page.mouse.move(header.x - 100, header.y - 170, { steps: 12 });
  deliver();
  await expect(page.locator(".explanation-answer")).toBeVisible();
  await expect(dialog).toHaveAttribute("data-gesture", "drag");
  await page.mouse.move(header.x - 200, header.y - 250, { steps: 12 });
  await page.mouse.up();
  expect((await dialog.boundingBox())!.x).toBeCloseTo(initial.x - 300, 0);
  const corner = (await dialog.locator('[data-resize="nw"]').boundingBox())!;
  await page.mouse.move(corner.x + 9, corner.y + 9);
  await page.mouse.down();
  await page.mouse.move(corner.x - 30, corner.y - 20, { steps: 6 });
  await expect(dialog).toHaveAttribute("data-gesture", "resize");
  await dialog.dispatchEvent("pointercancel", { pointerId: 1 });
  await expect(dialog).not.toHaveAttribute("data-gesture");
  const cancelled = (await dialog.boundingBox())!;
  await page.mouse.move(corner.x - 100, corner.y - 80);
  await page.mouse.up();
  expect((await dialog.boundingBox())!.width).toBeCloseTo(cancelled.width, 0);
  await page.getByRole("button", { name: "모달 닫기", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await openExplanation(page);
  await expect(dialog).toBeVisible();
  expect(errors).toEqual([]);
});

test("figure and table hover show floating questions without automatic AI requests", async ({
  page,
}) => {
  const requests: Payload[] = [];
  await mockAI(page, requests);
  await ready(page);
  for (const item of [
    { page: 3, label: "Figure 1", x: 0.5, y: 0.25 },
    { page: 6, label: "Table 1", x: 0.5, y: 0.2 },
  ]) {
    await page
      .getByRole("textbox", { name: "페이지 번호" })
      .fill(String(item.page));
    await page.getByRole("textbox", { name: "페이지 번호" }).press("Enter");
    const card = page.locator(`[data-page="${item.page}"]`);
    await card.locator(".page-toolbar").scrollIntoViewIfNeeded();
    await expect(card.locator("canvas")).toBeVisible();
    const box = await card.locator(".pdf-canvas-wrap").boundingBox();
    await page.mouse.move(
      box!.x + box!.width * item.x,
      box!.y + box!.height * item.y,
    );
    const button = page.getByRole("button", {
      name: `${item.label} 질문하기`,
      exact: true,
    });
    await expect(button).toBeVisible();
    const count = requests.length;
    await button.click();
    await expect(
      page.getByRole("dialog", { name: item.label, exact: true }),
    ).toBeVisible();
    await expect(page.locator(".visual-preview img")).toBeVisible();
    expect(requests).toHaveLength(count);
    await page
      .getByRole("textbox", { name: "선택한 내용에 질문" })
      .fill("이 그림이나 표의 핵심은?");
    await page.getByRole("button", { name: "선택한 내용 질문 보내기" }).click();
    await expect(page.locator(".explanation-answer")).toBeVisible();
    expect(requests[count].mode).toBe("figure");
    expect(requests[count].page).toBe(item.page);
    expect(requests[count].image).toMatch(/^data:image\/jpeg;base64,/);
    await page.getByRole("button", { name: "모달 닫기" }).click();
    await page.mouse.move(5, 5);
    await expect(page.locator(".figure-ask-floating")).toHaveCount(0);
  }
});

test("pending explanations keep background controls and function switching available", async ({
  page,
}) => {
  const requests: Payload[] = [];
  await mockAI(page, []);
  let release: () => void = () => {};
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/api/codex", async (route) => {
    const payload = route.request().postDataJSON() as Payload;
    requests.push(payload);
    if (payload.mode === "explain") {
      await pending;
      await route.abort().catch(() => {});
      return;
    }
    await route.fulfill({
      contentType: "application/x-ndjson",
      body:
        JSON.stringify({ type: "answer", text: translated }) +
        "\n" +
        JSON.stringify({ type: "done" }) +
        "\n",
    });
  });
  try {
    await ready(page);
    await selectPassage(page);
    await page
      .getByRole("toolbar", { name: "선택한 문장 작업" })
      .getByRole("button", { name: "쉬운 설명", exact: true })
      .click();
    await expect(page.locator(".modal-thinking")).toBeVisible();
    await page.getByRole("button", { name: "확대", exact: true }).click();
    await expect(
      page.getByRole("button", { name: "110%", exact: true }),
    ).toBeVisible();
    const translateTab = page
      .locator(".explanation-tabs")
      .getByRole("button", { name: "번역", exact: true });
    await expect(translateTab).toBeEnabled();
    await translateTab.click();
    await page
      .getByRole("button", { name: "선택한 문장 번역", exact: true })
      .click();
    await expect(page.locator(".explanation-answer")).toContainText(
      "어텐션만 있으면 됩니다",
    );
    expect(requests).toHaveLength(2);
    expect(requests[1].question).toContain("선택한 문장만");
    await expect(page.locator(".modal-thinking")).toHaveCount(0);
  } finally {
    release();
  }
});

for (const width of [1440, 390]) {
  test(`chat model dropdowns have no visible labels and larger text at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 1000 });
    await mockAI(page, []);
    await ready(page);
    if (width < 700)
      await page
        .getByRole("button", { name: "AI 패널 토글", exact: true })
        .click();
    const controls = page.locator(".chat-composer .model-controls.compact");
    await expect(controls).toBeVisible();
    await expect(controls.locator("label:has(select) > span")).toHaveCount(0);
    const model = controls.getByRole("combobox", {
      name: "채팅 Codex 모델",
      exact: true,
    });
    const reasoning = controls.getByRole("combobox", {
      name: "채팅 reasoning 강도",
      exact: true,
    });
    for (const select of [model, reasoning]) {
      await expect(select).toHaveCSS("font-size", "11px");
      await expect(select).toHaveCSS("height", "27px");
      const box = (await select.boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(width);
    }
    await model.selectOption("gpt-6.1-sol");
    await reasoning.selectOption("high");
    await expect(model).toHaveValue("gpt-6.1-sol");
    await expect(reasoning).toHaveValue("high");
    await page.getByRole("button", { name: "설정", exact: true }).click();
    const settings = page.getByRole("dialog", {
      name: "리더 설정",
      exact: true,
    });
    await expect(settings.locator(".model-controls label > span")).toHaveText([
      "Codex 모델",
      "Reasoning 강도",
    ]);
    await expect(
      settings.getByLabel("번역 Codex 모델", { exact: true }),
    ).toHaveValue("");
    const save = (await settings
      .getByRole("button", { name: "설정 저장", exact: true })
      .boundingBox())!;
    const dialog = (await settings.boundingBox())!;
    expect(save.y).toBeGreaterThanOrEqual(dialog.y);
    expect(save.y + save.height).toBeLessThan(dialog.y + dialog.height);
    await expect(
      settings.getByLabel("설정 Codex 모델", { exact: true }),
    ).toHaveValue("gpt-6.1-sol");
    await expect(
      settings.getByLabel("설정 reasoning 강도", { exact: true }),
    ).toHaveValue("high");
  });
}

test("settings and chat share persisted model, reasoning, fonts, and grey-first themes", async ({
  page,
}) => {
  const requests: Payload[] = [];
  await mockAI(page, requests);
  await ready(page);
  expect(
    await page.evaluate(() =>
      getComputedStyle(document.documentElement)
        .getPropertyValue("--purple")
        .trim(),
    ),
  ).toBe("#62666e");
  await page.getByRole("button", { name: "설정", exact: true }).click();
  await expect(
    page.locator('[data-slot="dialog-content"].settings-modal'),
  ).toBeVisible();
  const settingsBox = await page.locator(".settings-modal").boundingBox();
  const viewport = page.viewportSize()!;
  expect(
    Math.abs(settingsBox!.x + settingsBox!.width / 2 - viewport.width / 2),
  ).toBeLessThan(2);
  expect(settingsBox!.y).toBeGreaterThanOrEqual(0);
  expect(settingsBox!.y + settingsBox!.height).toBeLessThanOrEqual(
    viewport.height,
  );
  await page
    .getByLabel("설정 Codex 모델", { exact: true })
    .selectOption("gpt-6.1-sol");
  await page
    .getByLabel("설정 reasoning 강도", { exact: true })
    .selectOption("high");
  await page.getByLabel("AI 채팅 글자 크기 입력", { exact: true }).fill("17");
  await page.getByLabel("번역 본문 글자 크기 입력", { exact: true }).fill("19");
  await page.getByLabel("블루 테마", { exact: true }).click();
  await page.getByRole("button", { name: "설정 저장", exact: true }).click();
  await expect(page.getByLabel("채팅 Codex 모델", { exact: true })).toHaveValue(
    "gpt-6.1-sol",
  );
  await expect(
    page.getByLabel("채팅 reasoning 강도", { exact: true }),
  ).toHaveValue("high");
  await expect(
    page.getByRole("textbox", { name: "논문에 질문", exact: true }),
  ).toHaveCSS("font-size", "17px");
  await page
    .getByLabel("채팅 reasoning 강도", { exact: true })
    .selectOption("low");
  await page
    .getByRole("textbox", { name: "논문에 질문", exact: true })
    .fill("핵심 설명");
  await page.getByRole("button", { name: "질문 보내기", exact: true }).click();
  await expect(page.locator(".message.assistant .markdown")).toBeVisible();
  expect(requests[0].model).toBe("gpt-6.1-sol");
  expect(requests[0].reasoning).toBe("low");
  await ready(page);
  await expect(
    page.getByLabel("채팅 reasoning 강도", { exact: true }),
  ).toHaveValue("low");
  expect(
    await page.evaluate(() =>
      getComputedStyle(document.documentElement)
        .getPropertyValue("--purple")
        .trim(),
    ),
  ).toBe("#4775b4");
  await page.getByRole("button", { name: "설정", exact: true }).click();
  await expect(
    page.getByLabel("AI 채팅 글자 크기 입력", { exact: true }),
  ).toHaveValue("17");
  await expect(
    page.getByLabel("설정 reasoning 강도", { exact: true }),
  ).toHaveValue("low");
  await page
    .getByLabel("설정 Codex 모델", { exact: true })
    .selectOption("gpt-6-luna");
  await expect(
    page
      .getByLabel("설정 reasoning 강도", { exact: true })
      .locator('option[value="max"]'),
  ).toHaveCount(0);
  await page.getByLabel("그레이 테마", { exact: true }).click();
  await page.getByRole("button", { name: "설정 저장", exact: true }).click();
});

test("page and selected text translations use their own model without changing chat or explanations", async ({
  page,
}) => {
  const requests: Payload[] = [];
  await mockAI(page, requests);
  await ready(page);
  await page.getByRole("button", { name: "설정", exact: true }).click();
  const settings = page.getByRole("dialog", { name: "리더 설정", exact: true });
  await expect(settings.locator("#translation-model-input")).toHaveCount(0);
  await settings
    .getByLabel("설정 Codex 모델", { exact: true })
    .selectOption("gpt-6.1-sol");
  await settings
    .getByLabel("설정 reasoning 강도", { exact: true })
    .selectOption("max");
  await settings
    .getByLabel("번역 Codex 모델", { exact: true })
    .selectOption("gpt-6-luna");
  await expect(
    settings.getByLabel("설정 reasoning 강도", { exact: true }),
  ).toHaveValue("max");
  await settings
    .getByRole("button", { name: "설정 저장", exact: true })
    .click();
  await page.getByRole("button", { name: "1페이지 번역", exact: true }).click();
  await expect(
    page.locator('[data-translation-page="1"] .markdown'),
  ).toContainText("어텐션만 있으면 됩니다");
  expect(requests[0].mode).toBe("translate");
  expect(requests[0].model).toBe("gpt-6-luna");
  expect(requests[0].reasoning).toBeUndefined();

  await selectPassage(page);
  await page
    .getByRole("toolbar", { name: "선택한 문장 작업" })
    .getByRole("button", { name: "번역", exact: true })
    .click();
  await expect(page.locator(".explanation-answer")).toContainText(
    "어텐션만 있으면 됩니다",
  );
  expect(requests[1].mode).toBe("chat");
  expect(requests[1].question).toContain("선택한 문장만");
  expect(requests[1].model).toBe("gpt-6-luna");
  expect(requests[1].reasoning).toBeUndefined();
  await page.getByRole("button", { name: "모달 닫기", exact: true }).click();

  await openExplanation(page);
  expect(requests[2].mode).toBe("explain");
  expect(requests[2].model).toBe("gpt-6.1-sol");
  expect(requests[2].reasoning).toBe("max");
  await page.getByRole("button", { name: "모달 닫기", exact: true }).click();
  await page.getByRole("button", { name: "AI 패널 토글", exact: true }).click();
  await expect(page.getByLabel("채팅 Codex 모델", { exact: true })).toHaveValue(
    "gpt-6.1-sol",
  );
  await expect(
    page.getByLabel("채팅 reasoning 강도", { exact: true }),
  ).toHaveValue("max");
  await page
    .getByRole("textbox", { name: "논문에 질문", exact: true })
    .fill("핵심 아이디어를 설명해 줘");
  await page.getByRole("button", { name: "질문 보내기", exact: true }).click();
  await expect(page.locator(".message.assistant .markdown")).toBeVisible();
  expect(requests[3].model).toBe("gpt-6.1-sol");
  expect(requests[3].reasoning).toBe("max");
});

test("translation custom models persist, preserve cached translations, and can return to inheritance", async ({
  page,
}) => {
  const requests: Payload[] = [];
  await mockAI(page, requests);
  await ready(page);
  await page
    .getByLabel("채팅 Codex 모델", { exact: true })
    .selectOption("gpt-6.1-sol");
  await page
    .getByLabel("채팅 reasoning 강도", { exact: true })
    .selectOption("high");
  await page.getByRole("button", { name: "1페이지 번역", exact: true }).click();
  const translation = page.locator('[data-translation-page="1"]');
  await expect(translation.getByRole("status")).toContainText("번역 완료");
  expect(requests[0].model).toBe("gpt-6.1-sol");
  expect(requests[0].reasoning).toBe("high");

  await page.getByRole("button", { name: "설정", exact: true }).click();
  const settings = page.getByRole("dialog", { name: "리더 설정", exact: true });
  await settings
    .getByLabel("번역 Codex 모델", { exact: true })
    .selectOption("__custom__");
  await settings
    .getByLabel("번역 모델 이름 직접 입력", { exact: true })
    .fill("provider/custom-v2:fast");
  await settings
    .getByRole("button", { name: "설정 저장", exact: true })
    .click();
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          JSON.parse(localStorage.getItem("lumen-preferences") || "{}")
            .translationModel,
      ),
    )
    .toBe("provider/custom-v2:fast");
  await ready(page);
  await page.getByRole("button", { name: "설정", exact: true }).click();
  await expect(
    settings.getByLabel("번역 모델 이름 직접 입력", { exact: true }),
  ).toHaveValue("provider/custom-v2:fast");
  await expect(
    settings.getByLabel("설정 Codex 모델", { exact: true }),
  ).toHaveValue("gpt-6.1-sol");
  await expect(
    settings.getByLabel("설정 reasoning 강도", { exact: true }),
  ).toHaveValue("high");
  await settings
    .getByRole("button", { name: "설정 저장", exact: true })
    .click();
  await page.getByRole("button", { name: "1페이지 번역", exact: true }).click();
  await expect(translation.getByRole("status")).toContainText("번역 완료");
  expect(requests).toHaveLength(1);
  await translation
    .getByRole("button", { name: "1페이지 다시 번역하기", exact: true })
    .click();
  await expect.poll(() => requests.length).toBe(2);
  await expect(translation.getByRole("status")).toContainText("번역 완료");
  expect(requests[1].model).toBe("provider/custom-v2:fast");
  expect(requests[1].reasoning).toBeUndefined();

  await page.getByRole("button", { name: "설정", exact: true }).click();
  await settings
    .getByLabel("번역 Codex 모델", { exact: true })
    .selectOption("");
  await expect(settings.locator("#translation-model-input")).toHaveCount(0);
  await settings
    .getByRole("button", { name: "설정 저장", exact: true })
    .click();
  await translation
    .getByRole("button", { name: "1페이지 다시 번역하기", exact: true })
    .click();
  await expect.poll(() => requests.length).toBe(3);
  expect(requests[2].model).toBe("gpt-6.1-sol");
  expect(requests[2].reasoning).toBe("high");
});

test("invalid translation models neither persist nor block an unrelated chat request", async ({
  page,
}) => {
  const requests: Payload[] = [];
  await mockAI(page, requests);
  await ready(page);
  await page
    .getByLabel("채팅 Codex 모델", { exact: true })
    .selectOption("gpt-6.1-sol");
  await page.getByRole("button", { name: "설정", exact: true }).click();
  const settings = page.getByRole("dialog", { name: "리더 설정", exact: true });
  await settings
    .getByLabel("번역 Codex 모델", { exact: true })
    .selectOption("gpt-6-luna");
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          JSON.parse(localStorage.getItem("lumen-preferences") || "{}")
            .translationModel,
      ),
    )
    .toBe("gpt-6-luna");
  await settings
    .getByLabel("번역 Codex 모델", { exact: true })
    .selectOption("__custom__");
  await settings
    .getByLabel("번역 모델 이름 직접 입력", { exact: true })
    .fill("bad model --flag");
  await settings
    .getByRole("button", { name: "설정 저장", exact: true })
    .click();
  await expect(
    page.getByRole("status").filter({ hasText: "올바른 번역 모델 이름" }),
  ).toBeVisible();
  await expect(settings).toBeVisible();
  expect(
    await page.evaluate(
      () =>
        JSON.parse(localStorage.getItem("lumen-preferences") || "{}")
          .translationModel,
    ),
  ).toBe("gpt-6-luna");
  await settings
    .getByRole("button", { name: "모달 닫기", exact: true })
    .click();
  await page.getByRole("button", { name: "1페이지 번역", exact: true }).click();
  await expect(
    page.getByRole("status").filter({ hasText: "올바른 모델 이름" }),
  ).toBeVisible();
  expect(requests).toHaveLength(0);
  await page.getByRole("button", { name: "AI 패널 토글", exact: true }).click();
  await page
    .getByRole("textbox", { name: "논문에 질문", exact: true })
    .fill("핵심 아이디어");
  await page.getByRole("button", { name: "질문 보내기", exact: true }).click();
  await expect(page.locator(".message.assistant .markdown")).toBeVisible();
  expect(requests).toHaveLength(1);
  expect(requests[0].model).toBe("gpt-6.1-sol");
  expect(requests[0].mode).toBe("chat");
});

test("recognized figures and tables open visual explanations with their correct page image", async ({
  page,
}) => {
  const requests: Payload[] = [];
  await mockAI(page, requests);
  await ready(page);
  await page.getByRole("button", { name: /그림·표/ }).click();
  await page
    .locator(".figure-index-card")
    .filter({ hasText: "Figure 1" })
    .getByRole("button", { name: "설명 보기" })
    .click();
  await expect(
    page.getByRole("dialog", { name: "Figure 1", exact: true }),
  ).toBeVisible();
  await expect(page.locator(".explanation-answer")).toContainText(
    "Transformer",
  );
  expect(requests[0].mode).toBe("figure");
  expect(requests[0].selection).toContain("Transformer");
  expect(requests[0].image).toMatch(/^data:image\/jpeg;base64,/);
  expect(requests[0].pageText.length).toBeLessThanOrEqual(5000);
  expect(requests[0].context.length).toBeLessThanOrEqual(4000);
  await page.getByRole("button", { name: "모달 닫기" }).click();
  await page
    .locator(".figure-index-card")
    .filter({ has: page.locator(".figure-index-icon.table") })
    .first()
    .getByRole("button", { name: "설명 보기" })
    .click();
  await expect(
    page.getByRole("dialog", { name: "Table 1", exact: true }),
  ).toBeVisible();
  await expect(page.locator(".explanation-answer")).toBeVisible();
  expect(requests[1].selection).toMatch(/^Table 1:/);
  expect(requests[1].page).toBeGreaterThan(3);
});

test("area selection crops the rendered PDF image and opens an explanation", async ({
  page,
}) => {
  const requests: Payload[] = [];
  await mockAI(page, requests);
  await ready(page);
  await page
    .getByRole("button", { name: "그림 영역 선택", exact: true })
    .click();
  const box = (await page
    .locator('[data-page="1"] .pdf-canvas-wrap')
    .boundingBox())!;
  await page.mouse.move(box.x + 150, box.y + 150);
  await page.mouse.down();
  await page.mouse.move(box.x + 380, box.y + 360, { steps: 12 });
  await page.mouse.up();
  await expect(
    page.getByRole("dialog", { name: "선택한 영역", exact: true }),
  ).toBeVisible();
  await expect(page.locator(".explanation-answer")).toBeVisible();
  expect(requests[0].mode).toBe("figure");
  expect(requests[0].image).toMatch(/^data:image\/jpeg;base64,/);
  const dimensions = await page
    .locator(".visual-preview img")
    .evaluate((image: HTMLImageElement) => ({
      width: image.naturalWidth,
      height: image.naturalHeight,
    }));
  expect(dimensions.width).toBeLessThan(800);
  expect(dimensions.height).toBeLessThan(800);
  const inkPixels = await page
    .locator(".visual-preview img")
    .evaluate((image: HTMLImageElement) => {
      const canvas = document.createElement("canvas");
      canvas.width = image.naturalWidth;
      canvas.height = image.naturalHeight;
      const context = canvas.getContext("2d")!;
      context.drawImage(image, 0, 0);
      const pixels = context.getImageData(
        0,
        0,
        canvas.width,
        canvas.height,
      ).data;
      let ink = 0;
      for (let i = 0; i < pixels.length; i += 4)
        if (pixels[i] < 180 && pixels[i + 1] < 180 && pixels[i + 2] < 180)
          ink++;
      canvas.width = canvas.height = 0;
      return ink;
    });
  expect(inkPixels).toBeGreaterThan(100);
});

test("full summary is explicit, uses all pages, persists separately and leaves chat retrieval bounded", async ({ page }, testInfo) => {
  const requests: Payload[] = [];
  await mockAI(page, requests);
  await ready(page);
  await page.getByRole("button", { name: "전체 요약", exact: true }).click();
  expect(requests).toHaveLength(0);
  await page.getByRole("button", { name: "요약하기", exact: true }).click();
  await expect(page.locator(".summary-panel .markdown")).toContainText("Transformer");
  await expect(page.locator(".summary-panel .katex")).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("full-summary.png") });
  expect(requests).toHaveLength(1);
  expect(requests[0].mode).toBe("summary");
  expect(requests[0].retrievalSource).toBeUndefined();
  expect(requests[0].pageText).toBe("");
  expect(requests[0].history).toEqual([]);
  for (let number = 1; number <= 15; number++) expect(requests[0].context).toContain(`[p. ${number}]`);
  expect(requests[0].context.length).toBeGreaterThan(20000);
  await expect.poll(() => savedSession(page).then(session => session.summary?.text?.includes("Transformer"))).toBe(true);
  await page.reload();
  await page.getByRole("button", { name: "전체 요약", exact: true }).click();
  await expect(page.locator(".summary-panel .markdown")).toContainText("Transformer");
  expect(requests).toHaveLength(1);
  await page.getByRole("button", { name: "채팅", exact: true }).click();
  await page.getByRole("textbox", { name: "논문에 질문", exact: true }).fill("논문 전체를 요약해줘");
  await page.getByRole("button", { name: "질문 보내기", exact: true }).click();
  await expect(page.locator(".message.assistant .markdown")).toBeVisible();
  expect(requests[1].mode).toBe("chat");
  expect(requests[1].context.length).toBeLessThanOrEqual(20000);
  expect(requests[1].history).toEqual([]);
});

test("three-line summary uses full text and persists independently from full summary", async ({ page }, testInfo) => {
  const requests: Payload[] = [];
  await mockAI(page, requests);
  await ready(page);
  await page.getByRole("button", { name: "전체 요약", exact: true }).click();
  await page.getByRole("button", { name: "요약하기", exact: true }).click();
  await expect(page.locator(".summary-panel .markdown")).toContainText("Transformer");
  await page.getByRole("button", { name: "세 줄 요약", exact: true }).click();
  await expect(page.locator(".summary-panel .markdown")).toHaveCount(0);
  expect(requests).toHaveLength(1);
  await page.getByRole("button", { name: "요약하기", exact: true }).click();
  await expect(page.locator(".summary-panel .markdown li")).toHaveCount(3);
  expect(requests[1].mode).toBe("brief-summary");
  expect(requests[1].retrievalSource).toBeUndefined();
  expect(requests[1].context).toBe(requests[0].context);
  expect(requests[1].context).toContain("[p. 15]");
  expect(requests[1].history).toEqual([]);
  expect(requests[1].pageText).toBe("");
  await page.screenshot({ path: testInfo.outputPath("three-line-summary.png") });
  await expect.poll(() => savedSession(page).then(session => session.briefSummary?.text?.includes("핵심 기여입니다"))).toBe(true);
  await page.reload();
  await page.getByRole("button", { name: "세 줄 요약", exact: true }).click();
  await expect(page.locator(".summary-panel .markdown li")).toHaveCount(3);
  await page.getByRole("button", { name: "전체 요약", exact: true }).click();
  await expect(page.locator(".summary-panel .markdown")).toContainText("Transformer");
  expect(requests).toHaveLength(2);
});

for (const label of ["전체 요약", "세 줄 요약"]) {
  test(`${label} streams, cancels, reports errors and can be retried`, async ({ page }) => {
    await controlledAI(page);
    await ready(page);
    await page.getByRole("button", { name: label, exact: true }).click();
    await page.getByRole("button", { name: "요약하기", exact: true }).click();
    await streamEvent(page, { type: "delta", text: "아직 작성 중인 요약" });
    await expect(page.locator(".summary-panel .markdown")).toContainText("아직 작성 중");
    await expect(page.getByRole("button", { name: "요약 복사", exact: true })).toHaveCount(0);
    await page.getByRole("button", { name: "요약 중단", exact: true }).click();
    await expect(page.locator(".summary-panel [role=alert]")).toContainText("중단했습니다");
    expect(await page.evaluate(() => (window as unknown as StreamWindow).lumenTestStreams[0].aborted)).toBe(true);
    await page.getByRole("button", { name: "다시 요약하기", exact: true }).click();
    await expect.poll(() => page.evaluate(() => (window as unknown as StreamWindow).lumenTestStreams.length)).toBe(2);
    await streamEvent(page, { type: "error", message: "모델 입력 한도를 초과했습니다." });
    await expect(page.locator(".summary-panel [role=alert]")).toContainText("모델 입력 한도");
    await page.getByRole("button", { name: "요약하기", exact: true }).click();
    await expect.poll(() => page.evaluate(() => (window as unknown as StreamWindow).lumenTestStreams.length)).toBe(3);
    await streamEvent(page, { type: "answer", text: "완성된 논문 전체 요약" });
    await streamEvent(page, { type: "done" });
    await expect(page.locator(".summary-panel .markdown")).toContainText("완성된 논문 전체 요약");
    await expect(page.locator(".summary-panel [role=alert]")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "요약 복사", exact: true })).toBeVisible();
  });
}

test("general chat retrieves remote evidence for Korean questions and keeps short follow-ups on topic", async ({ page }) => {
  const requests: Payload[] = [];
  await mockAI(page, requests);
  await ready(page);
  await page.getByRole("textbox", { name: "논문에 질문", exact: true })
    .fill("학습률 스케줄과 warmup은 어떻게 설정돼?");
  await page.getByRole("button", { name: "질문 보내기", exact: true }).click();
  await expect(page.locator(".message.assistant .markdown")).toBeVisible();
  expect(requests[0].page).toBe(1);
  expect(requests[0].retrievalSource?.pages).toHaveLength(15);
  expect(requests[0].pageText).toBe("");
  expect(requests[0].context).toContain("[p. 7]");
  expect(requests[0].context).toContain("4000");
  expect(requests[0].context).not.toContain("[p. 15]");
  expect(requests[0].context.length).toBeLessThanOrEqual(20000);
  await page.getByRole("textbox", { name: "논문에 질문", exact: true }).fill("그럼 왜 그렇게 해?");
  await page.getByRole("button", { name: "질문 보내기", exact: true }).click();
  await expect(page.locator(".message.assistant .markdown")).toHaveCount(2);
  expect(requests[1].context).toContain("[p. 7]");
  expect(requests[1].context).toContain("4000");
  expect(requests[1].history?.[0].text).toContain("학습률");
});

test("chat keeps conversation context and answers can become persistent notes", async ({
  page,
}) => {
  const requests: Payload[] = [];
  await mockAI(page, requests);
  await ready(page);
  await page
    .getByRole("textbox", { name: "논문에 질문", exact: true })
    .fill("핵심 기여가 뭐야?");
  await page.getByRole("button", { name: "질문 보내기", exact: true }).click();
  await expect(page.locator(".message.assistant .markdown")).toContainText(
    "Transformer",
  );
  await page
    .getByRole("textbox", { name: "논문에 질문", exact: true })
    .fill("그럼 RNN과 어떻게 달라?");
  await page
    .getByRole("textbox", { name: "논문에 질문", exact: true })
    .press("Enter");
  await expect(page.locator(".message.assistant .markdown")).toHaveCount(2);
  expect(requests[1].history?.[0].text).toBe("핵심 기여가 뭐야?");
  expect(requests[1].history?.[1].role).toBe("assistant");
  await page.getByRole("button", { name: "답변 노트로 저장" }).last().click();
  await page.getByRole("button", { name: /^노트/ }).click();
  await expect(page.locator(".note-card")).toContainText("Transformer");
  const downloaded = page.waitForEvent("download");
  await page.getByRole("button", { name: "내보내기", exact: true }).click();
  const file = await downloaded;
  expect(file.suggestedFilename()).toMatch(/notes\.md$/);
  expect(await readFile((await file.path())!, "utf8")).toContain("Transformer");
  await expect
    .poll(() =>
      savedSession(page).then(session => JSON.stringify(session)),
    )
    .toContain('"notes":[{');
  await ready(page);
  await page.getByRole("button", { name: /^노트/ }).click();
  await expect(page.locator(".note-card")).toContainText("Transformer");
  await page.getByRole("button", { name: "노트 삭제", exact: true }).click();
  await expect(page.locator(".note-card")).toHaveCount(0);
});

test("PDF uploads survive a browser reload and appear in the local library", async ({
  page,
}) => {
  await mockAI(page, []);
  await ready(page);
  await page.getByLabel("PDF 파일 선택", { exact: true }).setInputFiles({
    name: "my-research.pdf",
    mimeType: "application/pdf",
    buffer: await readFile("public/attention-is-all-you-need.pdf"),
  });
  await expect(page.locator(".sidebar-paper p")).toHaveText("my-research.pdf");
  await expect(page.locator(".paper-page-count")).toHaveText("15페이지");
  await page.reload();
  await expect(page.locator(".sidebar-paper p")).toHaveText("my-research.pdf");
  await expect(page.locator('[data-page="1"] canvas')).toBeVisible();
  await page
    .getByRole("button", { name: "내 라이브러리", exact: true })
    .click();
  await expect(
    page.getByRole("dialog", { name: "라이브러리", exact: true }),
  ).toBeVisible();
  await expect(
    page.locator(".library-paper").filter({ hasText: "my-research" }),
  ).toBeVisible();
});

test("rejects non-PDF uploads without losing the current paper", async ({
  page,
}) => {
  await mockAI(page, []);
  await ready(page);
  await page.getByLabel("PDF 파일 선택", { exact: true }).setInputFiles({
    name: "fake.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from("not a PDF"),
  });
  await expect(page.getByRole("status")).toContainText("올바른 PDF");
  await expect(page.locator('[data-page="1"] canvas')).toBeVisible();
});

test("AI failure is visible and cancelling a pending answer releases the UI", async ({
  page,
}) => {
  await mockAI(page, []);
  await page.route("**/api/codex", (route) =>
    route.fulfill({
      status: 429,
      json: { error: "사용 한도를 확인해 주세요." },
    }),
  );
  await ready(page);
  await page
    .getByRole("textbox", { name: "논문에 질문", exact: true })
    .fill("질문");
  await page.getByRole("button", { name: "질문 보내기", exact: true }).click();
  await expect(page.locator(".message.error")).toContainText(
    "사용 한도를 확인해 주세요.",
  );
  await page.unroute("**/api/codex");
  let release: () => void = () => {};
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/api/codex", async (route) => {
    await pending;
    await route.abort().catch(() => {});
  });
  await page
    .getByRole("textbox", { name: "논문에 질문", exact: true })
    .fill("다시 질문");
  await page.getByRole("button", { name: "질문 보내기", exact: true }).click();
  await page.getByRole("button", { name: "답변 중단", exact: true }).click();
  await expect(page.locator(".message.error").last()).toContainText(
    "요청을 중단했습니다.",
  );
  release();
  await expect(
    page.getByRole("button", { name: "답변 중단", exact: true }),
  ).toHaveCount(0);
});

test("search finds page matches and model settings reach the next request", async ({
  page,
}) => {
  const requests: Payload[] = [];
  await mockAI(page, requests);
  await ready(page);
  await page.getByRole("button", { name: "논문 검색", exact: true }).click();
  const searchInput = page.getByRole("textbox", { name: "논문 본문 검색", exact: true });
  await searchInput.fill("  POSITIONAL encoding  ");
  const result = page.locator(".search-results button").first();
  await expect(result.locator("mark").first()).toHaveCSS("background-color", "rgb(255, 224, 102)");
  const resultPage = Number((await result.locator("strong").innerText()).replace(/\D/g, ""));
  await result.click();
  const visibleMatches = () => page.evaluate(number => Array.from(CSS.highlights.get("lumen-pdf-search") || [])
    .filter(range => range instanceof Range && range.startContainer.isConnected &&
      range.startContainer.parentElement?.closest(`[data-page="${number}"]`) &&
      /positional\s*encoding/i.test(range.toString()) && range.getBoundingClientRect().width > 0).length, resultPage);
  await expect.poll(visibleMatches).toBeGreaterThan(0);
  const canvas = page.locator(`[data-page="${resultPage}"] canvas`);
  const width = (await canvas.boundingBox())!.width;
  await page.getByRole("button", { name: "확대", exact: true }).click();
  await expect.poll(async () => (await canvas.boundingBox())?.width || 0).toBeGreaterThan(width);
  await expect.poll(visibleMatches).toBeGreaterThan(0);
  await page.locator(`[data-page="${resultPage}"] .textLayer span`).filter({ hasText: /positional/i }).first().scrollIntoViewIfNeeded();
  await page.screenshot({ path: test.info().outputPath("search-highlight.png") });
  await page.getByRole("button", { name: "논문 검색", exact: true }).click();
  await searchInput.fill("");
  await expect.poll(() => page.evaluate(() => CSS.highlights.get("lumen-pdf-search")?.size || 0)).toBe(0);
  await page.getByRole("button", { name: "검색 닫기", exact: true }).click();
  await page.getByRole("button", { name: "설정", exact: true }).click();
  await page
    .getByLabel("설정 Codex 모델", { exact: true })
    .selectOption("__custom__");
  await page.locator("#model-input").fill("test-model");
  await page.getByRole("button", { name: "설정 저장", exact: true }).click();
  await page
    .getByRole("textbox", { name: "논문에 질문", exact: true })
    .fill("질문");
  await page.getByRole("button", { name: "질문 보내기", exact: true }).click();
  await expect(page.locator(".message.assistant .markdown")).toBeVisible();
  expect(requests[0].model).toBe("test-model");
});

test("mobile starts with an unobstructed PDF and can open the AI panel", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockAI(page, []);
  await ready(page);
  await expect(
    page.getByRole("complementary", { name: "AI 도우미" }),
  ).toHaveCount(0);
  await expect(page.locator('[data-page="1"] canvas')).toBeVisible();
  await page.getByRole("button", { name: "AI 패널 토글", exact: true }).click();
  await expect(
    page.getByRole("complementary", { name: "AI 도우미" }),
  ).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    390,
  );
  await page.getByRole("button", { name: "AI 패널 닫기", exact: true }).click();
  await expect(
    page.getByRole("complementary", { name: "AI 도우미" }),
  ).toHaveCount(0);
  await page.getByRole("button", { name: "AI 패널 토글", exact: true }).click();
  await expect(
    page.getByLabel("채팅 Codex 모델", { exact: true }),
  ).toBeVisible();
});

test("local API rejects cross-origin requests and invalid payloads before starting Codex", async ({
  request,
}) => {
  const foreign = await request.post("/api/codex", {
    headers: { Origin: "https://example.com" },
    data: {},
  });
  expect(foreign.status()).toBe(403);
  const invalid = await request.post("/api/codex", {
    data: { mode: "chat", page: -1, command: "bad" },
  });
  expect(invalid.status()).toBe(400);
  const unsupportedImage = await request.post("/api/codex", {
    data: {
      mode: "figure",
      title: "paper",
      page: 1,
      pageText: "text",
      context: "text",
      image: "data:image/jpeg;base64,AAAA",
    },
  });
  expect(unsupportedImage.status()).toBe(400);
  const status = await request.get("/api/codex/status", {
    headers: { "Sec-Fetch-Site": "cross-site" },
  });
  expect(status.status()).toBe(403);
});


test("streaming preserves the reader's scroll position when they review earlier text", async ({ page }) => {
  await controlledAI(page);
  await ready(page);
  await page.getByRole("textbox", { name: "논문에 질문", exact: true }).fill("긴 설명을 해줘");
  await page.getByRole("button", { name: "질문 보내기", exact: true }).click();
  await streamEvent(page, { type: "delta", text: "설명 문단입니다.\n\n".repeat(100) });
  await expect(page.locator(".message.assistant .markdown")).toContainText("설명 문단");
  await page.locator(".chat-scroll").evaluate(element => { element.scrollTop = 0; element.dispatchEvent(new Event("scroll")); });
  await streamEvent(page, { type: "delta", text: "새로운 끝 문장입니다." });
  await expect(page.locator(".message.assistant .markdown")).toContainText("새로운 끝 문장");
  expect(await page.locator(".chat-scroll").evaluate(element => element.scrollTop)).toBeLessThan(5);
  await streamEvent(page, { type: "done" });
});

test("a checkpoint restored after closing an unfinished answer is marked incomplete", async ({ page }) => {
  await controlledAI(page);
  await ready(page);
  await page.getByRole("textbox", { name: "논문에 질문", exact: true }).fill("중간 저장을 확인해 줘");
  await page.getByRole("button", { name: "질문 보내기", exact: true }).click();
  await streamEvent(page, { type: "delta", text: "저장할 첫 문장입니다." });
  await page.waitForTimeout(5100);
  await streamEvent(page, { type: "delta", text: " 아직 작성 중입니다." });
  await expect.poll(() => savedSession(page).then(session => session.messages?.at(-1)?.incomplete)).toBe(true);
  await page.reload();
  await expect(page.locator(".message.assistant")).toContainText("저장할 첫 문장");
  await expect(page.locator(".message.assistant [role=alert]")).toContainText("완료되기 전에");
});
