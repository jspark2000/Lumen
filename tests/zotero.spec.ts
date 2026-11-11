import { savedSession } from "./storage-helpers";
import { test, expect, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";

const reference = {
  key: "PDF00001",
  library: "user",
  serverId: "server-1",
  title: "A Zotero Paper",
  name: "zotero-paper.pdf",
};
const sourceId = "zotero:server-1:user:PDF00001";

async function ready(page: Page) {
  await page.route("**/api/codex/status", (route) =>
    route.fulfill({
      json: {
        installed: true,
        authenticated: true,
        message: "Connected",
        version: "test",
      },
    }),
  );
  await page.route("**/api/codex/models", (route) =>
    route.fulfill({ json: { models: [], source: "test" } }),
  );
  await page.route("**/api/codex", (route) =>
    route.fulfill({
      contentType: "application/x-ndjson",
      body:
        JSON.stringify({
          type: "answer",
          text: "Zotero 논문의 설명입니다. [p. 1]",
        }) +
        "\n" +
        JSON.stringify({ type: "done" }) +
        "\n",
    }),
  );
  await page.goto("/");
  await expect(
    page.getByRole("button", { name: "1페이지 번역", exact: true }),
  ).toBeEnabled();
  await expect(page.locator('[data-page="1"] .textLayer')).toBeVisible();
}

async function mockZotero(page: Page) {
  const bytes = await readFile("tests/fixtures/two-column.pdf");
  const requests: { method: string; path: string; query: URLSearchParams }[] =
    [];
  const state = {
    connected: true,
    filePresent: true,
    title: reference.title,
    changed: false,
    collections: [
      { key: "COLL0001", name: "AI", parentKey: null },
      { key: "COLL0002", name: "Transformers", parentKey: "COLL0001" },
      { key: "EMPTY001", name: "Empty", parentKey: null },
    ],
  };
  await page.route("**/api/zotero/**", async (route) => {
    const url = new URL(route.request().url());
    const method = route.request().method();
    requests.push({ method, path: url.pathname, query: url.searchParams });
    expect(["GET", "HEAD"]).toContain(method);
    if (url.pathname.endsWith("/libraries")) {
      await route.fulfill(
        state.connected
          ? {
              json: {
                libraries: [
                  { id: "user", name: "내 라이브러리" },
                  { id: "group:123", name: "Research Group" },
                ],
                serverId: "server-1",
              },
            }
          : {
              status: 503,
              json: {
                code: "api-disabled",
                error: "Zotero의 로컬 API가 비활성화되어 있습니다.",
              },
            },
      );
    } else if (url.pathname.endsWith("/collections")) {
      await route.fulfill({
        json: {
          collections:
            url.searchParams.get("library") === "group:123"
              ? [{ key: "GROUP001", name: "Group Collection", parentKey: null }]
              : state.collections,
          serverId: "server-1",
        },
      });
    } else if (url.pathname.endsWith("/items")) {
      const start = Number(url.searchParams.get("start"));
      const q = url.searchParams.get("q") || "";
      const collection = url.searchParams.get("collection");
      await route.fulfill({
        json: {
          items:
            q === "missing" || collection === "EMPTY001"
              ? []
              : [
                  {
                    ...reference,
                    library: url.searchParams.get("library") || "user",
                    title: start
                      ? "Older Zotero Paper"
                      : collection === "COLL0001"
                        ? "AI Collection Paper"
                        : collection === "COLL0002"
                          ? "Transformer Collection Paper"
                          : collection === "GROUP001"
                            ? "Group Collection Paper"
                            : state.title,
                  },
                ],
          start,
          nextStart: !start && !q && collection !== "EMPTY001" ? 24 : null,
          serverId: "server-1",
        },
      });
    } else if (method === "HEAD") {
      await route.fulfill(
        state.changed
          ? { status: 409 }
          : state.filePresent
            ? {
                status: 200,
                headers: {
                  "Content-Type": "application/pdf",
                  "Content-Length": String(bytes.length),
                },
              }
            : { status: 404 },
      );
    } else {
      await route.fulfill({ contentType: "application/pdf", body: bytes });
    }
  });
  return { requests, state };
}

async function showZotero(page: Page) {
  await page
    .getByRole("button", { name: "내 라이브러리", exact: true })
    .click();
  await page.getByRole("tab", { name: "Zotero", exact: true }).click();
}

test("Zotero is lazy and read-only; PDF references are separate from local uploads and restore with notes", async ({
  page,
}) => {
  const { requests } = await mockZotero(page);
  await ready(page);
  expect(requests).toHaveLength(0);
  await page
    .getByRole("button", { name: "내 라이브러리", exact: true })
    .click();
  await expect(
    page.getByRole("tab", { name: "로컬", exact: true }),
  ).toHaveAttribute("aria-selected", "true");
  expect(requests).toHaveLength(0);
  await page.getByRole("tab", { name: "Zotero", exact: true }).click();
  await expect(page.locator(".zotero-paper")).toContainText("A Zotero Paper");
  await expect(page.locator(".upload-zone")).toHaveCount(0);
  expect(
    requests.filter((request) => request.path.endsWith("/pdf")),
  ).toHaveLength(0);
  await page.locator(".zotero-paper").click();
  await expect(page.locator(".sidebar-paper p")).toHaveText("zotero-paper.pdf");
  await expect(page.locator(".paper-page-count")).toHaveText("1페이지");
  await expect(page.locator('[data-page="1"] .textLayer')).toBeVisible();
  expect(
    requests
      .filter((request) => request.path.endsWith("/pdf"))
      .map((request) => request.method),
  ).toEqual(["HEAD", "GET"]);
  await page
    .getByRole("textbox", { name: "논문에 질문", exact: true })
    .fill("이 Zotero 논문을 설명해 줘");
  await page.getByRole("button", { name: "질문 보내기", exact: true }).click();
  await expect(page.locator(".message.assistant")).toContainText(
    "Zotero 논문의 설명",
  );
  await page.getByRole("button", { name: "답변 노트로 저장" }).click();
  await expect
    .poll(() =>
      savedSession(page, sourceId).then(session => JSON.stringify(session)),
    )
    .toContain('"notes":[{');
  await page.reload();
  await expect(page.locator(".sidebar-paper p")).toHaveText("zotero-paper.pdf");
  await expect(page.locator('[data-page="1"] .textLayer')).toBeVisible();
  await page.getByRole("button", { name: /^노트/ }).click();
  await expect(page.locator(".note-card")).toContainText("Zotero 논문의 설명");
  await page
    .getByRole("button", { name: "내 라이브러리", exact: true })
    .click();
  await expect(page.locator(".library-paper")).toHaveCount(1);
  await expect(page.locator(".library-paper")).toContainText(
    "Attention Is All You Need",
  );
  const savedCount = await page.evaluate(
    () =>
      new Promise<number>((resolve, reject) => {
        const request = indexedDB.open("lumen-library", 2);
        request.onsuccess = () => {
          const db = request.result;
          const count = db
            .transaction("papers", "readonly")
            .objectStore("papers")
            .count();
          count.onsuccess = () => {
            db.close();
            resolve(count.result);
          };
          count.onerror = () => reject(count.error);
        };
      }),
  );
  expect(savedCount).toBe(0);
  expect(
    requests.every((request) => ["GET", "HEAD"].includes(request.method)),
  ).toBe(true);
});

test("Zotero search debounces, pagination stays bounded, and group selection/refresh read updated metadata", async ({
  page,
}) => {
  const { requests, state } = await mockZotero(page);
  await ready(page);
  await showZotero(page);
  await expect(page.locator(".zotero-paper")).toContainText("A Zotero Paper");
  await page.getByRole("button", { name: "Zotero 다음 페이지" }).click();
  await expect(page.locator(".zotero-paper")).toContainText(
    "Older Zotero Paper",
  );
  await page.getByRole("button", { name: "Zotero 이전 페이지" }).click();
  await expect(page.locator(".zotero-paper")).toContainText("A Zotero Paper");
  const input = page.getByRole("textbox", { name: "Zotero 라이브러리 검색" });
  await input.fill("trans");
  await input.fill("transformer");
  await expect
    .poll(() =>
      requests
        .filter((request) => request.path.endsWith("/items"))
        .at(-1)
        ?.query.get("q"),
    )
    .toBe("transformer");
  expect(
    requests.filter((request) => request.query.get("q") === "trans"),
  ).toHaveLength(0);
  await input.fill("missing");
  await expect(
    page.getByText("검색 결과에 PDF가 없습니다.", { exact: true }),
  ).toBeVisible();
  await input.fill("");
  await expect(page.locator(".zotero-paper")).toBeVisible();
  await page
    .getByRole("combobox", { name: "Zotero 라이브러리 선택" })
    .selectOption("group:123");
  await expect
    .poll(() =>
      requests
        .filter((request) => request.path.endsWith("/items"))
        .at(-1)
        ?.query.get("library"),
    )
    .toBe("group:123");
  await expect(page.locator(".zotero-paper")).toBeVisible();
  state.title = "Updated Zotero Paper";
  await page.getByRole("button", { name: "Zotero 새로고침" }).click();
  await expect(page.locator(".zotero-paper")).toContainText(
    "Updated Zotero Paper",
  );
  await page.locator(".zotero-paper").click();
  await expect(page.locator(".sidebar-paper p")).toHaveText("zotero-paper.pdf");
  await expect
    .poll(() => page.evaluate(() => localStorage.getItem("lumen-active-paper")))
    .toBe("zotero:server-1:group:123:PDF00001");
});

test("collections show hierarchy and scope papers, search, pagination, refresh, and library changes", async ({
  page,
}) => {
  const { requests, state } = await mockZotero(page);
  await ready(page);
  await showZotero(page);
  const navigation = page.getByRole("navigation", {
    name: "Zotero 컬렉션",
    exact: true,
  });
  await expect(navigation).toBeVisible();
  await expect(
    navigation.getByRole("button", { name: "전체 논문", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await expect(
    navigation.getByRole("button", { name: "Transformers", exact: true }),
  ).toHaveAttribute("data-depth", "1");
  await navigation.getByRole("button", { name: "AI", exact: true }).click();
  await expect(page.locator(".zotero-paper")).toHaveText("AI Collection Paper");
  await page
    .getByRole("button", { name: "Zotero 다음 페이지", exact: true })
    .click();
  await expect(page.locator(".zotero-paper")).toHaveText("Older Zotero Paper");
  await navigation
    .getByRole("button", { name: "Transformers", exact: true })
    .click();
  await expect(page.locator(".zotero-paper")).toHaveText(
    "Transformer Collection Paper",
  );
  const lastItems = () =>
    requests.filter((value) => value.path.endsWith("/items")).at(-1)!;
  expect(lastItems().query.get("collection")).toBe("COLL0002");
  expect(lastItems().query.get("start")).toBe("0");
  const search = page.getByRole("textbox", { name: "Zotero 라이브러리 검색" });
  await search.fill("missing");
  await expect(
    page.getByText("검색 결과에 PDF가 없습니다.", { exact: true }),
  ).toBeVisible();
  expect(lastItems().query.get("collection")).toBe("COLL0002");
  expect(lastItems().query.get("q")).toBe("missing");
  await search.fill("");
  await expect(page.locator(".zotero-paper")).toHaveText(
    "Transformer Collection Paper",
  );
  expect(
    requests.filter((value) => value.path.endsWith("/collections")),
  ).toHaveLength(1);
  await navigation.getByRole("button", { name: "Empty", exact: true }).click();
  await expect(
    page.getByText("이 컬렉션에 PDF 첨부 파일이 없습니다.", { exact: true }),
  ).toBeVisible();
  await expect(page.locator(".zotero-paper")).toHaveCount(0);
  state.collections = state.collections.filter(
    (value) => value.key !== "EMPTY001",
  );
  state.collections[0].name = "Updated AI";
  await page
    .getByRole("button", { name: "Zotero 새로고침", exact: true })
    .click();
  await expect(
    navigation.getByRole("button", { name: "Updated AI", exact: true }),
  ).toBeVisible();
  await expect(
    navigation.getByRole("button", { name: "Empty", exact: true }),
  ).toHaveCount(0);
  await expect(page.locator(".zotero-paper")).toHaveText("A Zotero Paper");
  expect(lastItems().query.has("collection")).toBe(false);
  await navigation
    .getByRole("button", { name: "Transformers", exact: true })
    .click();
  await expect(page.locator(".zotero-paper")).toHaveText(
    "Transformer Collection Paper",
  );
  await page
    .getByRole("combobox", { name: "Zotero 라이브러리 선택", exact: true })
    .selectOption("group:123");
  await expect(
    navigation.getByRole("button", { name: "Group Collection", exact: true }),
  ).toBeVisible();
  await expect(
    navigation.getByRole("button", { name: "Transformers", exact: true }),
  ).toHaveCount(0);
  await expect(page.locator(".zotero-paper")).toHaveText("A Zotero Paper");
  expect(lastItems().query.has("collection")).toBe(false);
  await navigation
    .getByRole("button", { name: "Group Collection", exact: true })
    .click();
  await expect(page.locator(".zotero-paper")).toHaveText(
    "Group Collection Paper",
  );
  expect(lastItems().query.get("library")).toBe("group:123");
  expect(lastItems().query.get("collection")).toBe("GROUP001");
  await page.locator(".zotero-paper").click();
  await expect(page.locator(".sidebar-paper p")).toHaveText("zotero-paper.pdf");
  await expect(page.locator(".paper-page-count")).toHaveText("1페이지");
  expect(
    requests
      .filter((value) => value.path.endsWith("/pdf"))
      .map((value) => value.method),
  ).toEqual(["HEAD", "GET"]);
});

test("a late collection response cannot replace the newly selected collection", async ({
  page,
}) => {
  await mockZotero(page);
  let release!: () => void;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  let requested = false;
  await page.route("**/api/zotero/items?*", async (route) => {
    if (
      new URL(route.request().url()).searchParams.get("collection") !==
      "COLL0001"
    )
      return route.fallback();
    requested = true;
    await pending;
    await route
      .fulfill({
        json: {
          items: [{ ...reference, title: "Stale collection paper" }],
          start: 0,
          nextStart: null,
        },
      })
      .catch(() => {});
  });
  await ready(page);
  await showZotero(page);
  const navigation = page.getByRole("navigation", {
    name: "Zotero 컬렉션",
    exact: true,
  });
  await navigation.getByRole("button", { name: "AI", exact: true }).click();
  await expect.poll(() => requested).toBe(true);
  await navigation
    .getByRole("button", { name: "Transformers", exact: true })
    .click();
  await expect(page.locator(".zotero-paper")).toHaveText(
    "Transformer Collection Paper",
  );
  release();
  await page.waitForTimeout(300);
  await expect(page.locator(".zotero-paper")).toHaveText(
    "Transformer Collection Paper",
  );
  await expect(
    navigation.getByRole("button", { name: "Transformers", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
});

test("switching collections cancels a pending PDF lookup and keeps the current paper", async ({
  page,
}) => {
  await mockZotero(page);
  let release!: () => void;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  let requested = false;
  await page.route("**/api/zotero/pdf?*", async (route) => {
    if (route.request().method() !== "HEAD") return route.fallback();
    requested = true;
    await pending;
    await route
      .fulfill({ status: 200, headers: { "Content-Length": "1024" } })
      .catch(() => {});
  });
  await ready(page);
  await showZotero(page);
  await expect(page.locator(".zotero-paper")).toBeVisible();
  await page.locator(".zotero-paper").click();
  await expect.poll(() => requested).toBe(true);
  await page
    .getByRole("navigation", { name: "Zotero 컬렉션", exact: true })
    .getByRole("button", { name: "Transformers", exact: true })
    .click();
  await expect(page.locator(".zotero-paper")).toHaveText(
    "Transformer Collection Paper",
  );
  release();
  await page.waitForTimeout(300);
  await expect(page.locator(".sidebar-paper p")).toHaveText(
    "Vaswani et al. · 2017",
  );
  expect(
    await page.evaluate(() => localStorage.getItem("lumen-active-zotero")),
  ).toBeNull();
});

test("offline/disabled Zotero shows setup and reconnect without affecting the local library", async ({
  page,
}) => {
  const { state } = await mockZotero(page);
  state.connected = false;
  await ready(page);
  await showZotero(page);
  await expect(page.getByRole("alert")).toContainText("로컬 API가 비활성화");
  await expect(page.getByRole("alert")).toContainText("Zotero 설정 → 고급");
  await page.getByRole("tab", { name: "로컬", exact: true }).click();
  await expect(page.locator(".upload-zone")).toBeVisible();
  await page.getByRole("tab", { name: "Zotero", exact: true }).click();
  await expect(page.getByRole("alert")).toBeVisible();
  state.connected = true;
  await page.getByRole("button", { name: "다시 연결", exact: true }).click();
  await expect(page.locator(".zotero-paper")).toContainText("A Zotero Paper");
  await expect(page.getByRole("alert")).toHaveCount(0);
});

test("missing PDFs and changed Zotero instances keep the current paper and allow retry", async ({
  page,
}) => {
  const { state, requests } = await mockZotero(page);
  await ready(page);
  await showZotero(page);
  state.filePresent = false;
  await page.locator(".zotero-paper").click();
  await expect(page.getByRole("alert")).toContainText("로컬에 있는지");
  await expect(
    page.getByRole("dialog", { name: "라이브러리", exact: true }),
  ).toBeVisible();
  await expect(page.locator(".sidebar-paper p")).toHaveText(
    "Vaswani et al. · 2017",
  );
  expect(
    requests.filter(
      (request) => request.path.endsWith("/pdf") && request.method === "GET",
    ),
  ).toHaveLength(0);
  state.filePresent = true;
  state.changed = true;
  await page.locator(".zotero-paper").click();
  await expect(page.getByRole("alert")).toContainText("라이브러리가 변경");
  state.changed = false;
  await page.locator(".zotero-paper").click();
  await expect(page.locator(".sidebar-paper p")).toHaveText("zotero-paper.pdf");
});

test("closing the library cancels a pending PDF lookup and cannot switch papers afterwards", async ({
  page,
}) => {
  await mockZotero(page);
  let release!: () => void;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  let requested = false;
  await page.route("**/api/zotero/pdf?*", async (route) => {
    if (route.request().method() === "HEAD") {
      requested = true;
      await pending;
      await route
        .fulfill({ status: 200, headers: { "Content-Length": "1024" } })
        .catch(() => {});
    } else await route.fallback();
  });
  await ready(page);
  await showZotero(page);
  await page.locator(".zotero-paper").click();
  await expect.poll(() => requested).toBe(true);
  await page.getByRole("button", { name: "모달 닫기", exact: true }).click();
  release();
  await page.waitForTimeout(300);
  await expect(page.locator(".sidebar-paper p")).toHaveText(
    "Vaswani et al. · 2017",
  );
  expect(
    await page.evaluate(() => localStorage.getItem("lumen-active-zotero")),
  ).toBeNull();
});

test("Zotero tabs remain usable on mobile and unsupported write methods are rejected", async ({
  page,
  request,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockZotero(page);
  await ready(page);
  await page
    .getByRole("button", { name: "라이브러리 열기", exact: true })
    .click();
  await page.getByRole("tab", { name: "Zotero", exact: true }).click();
  await expect(page.locator(".zotero-paper")).toBeVisible();
  await expect(
    page.getByRole("navigation", { name: "Zotero 컬렉션", exact: true }),
  ).toBeHidden();
  await page
    .getByRole("combobox", { name: "Zotero 컬렉션 선택", exact: true })
    .selectOption("COLL0002");
  await expect(page.locator(".zotero-paper")).toHaveText(
    "Transformer Collection Paper",
  );
  const dialog = (await page
    .getByRole("dialog", { name: "라이브러리", exact: true })
    .boundingBox())!;
  expect(dialog.x).toBeGreaterThanOrEqual(0);
  expect(dialog.x + dialog.width).toBeLessThanOrEqual(390);
  await page.getByRole("tab", { name: "로컬", exact: true }).focus();
  await page.keyboard.press("ArrowRight");
  await expect(
    page.getByRole("tab", { name: "Zotero", exact: true }),
  ).toHaveAttribute("aria-selected", "true");
  for (const path of [
    "libraries",
    "collections",
    "items",
    "pdf?key=PDF00001",
  ]) {
    const result = await request.post(`/api/zotero/${path}`, { data: {} });
    expect(result.status()).toBe(405);
  }
});
