import { test, expect, type Page } from "@playwright/test";

const label = "오른쪽 사이드바 너비 조절";
const panel = (page: Page) =>
  page.getByRole("complementary", { name: "AI 도우미" });
const width = async (page: Page) =>
  Math.round((await panel(page).boundingBox())!.width);

async function drag(page: Page, delta: number, release = true) {
  const box = (await page
    .getByRole("separator", { name: label })
    .boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + delta, box.y + box.height / 2, {
    steps: 8,
  });
  if (release) await page.mouse.up();
}

test.beforeEach(async ({ page }) => {
  await page.route("**/api/codex/status", (route) =>
    route.fulfill({
      json: {
        installed: true,
        authenticated: true,
        message: "Test",
      },
    }),
  );
  await page.route("**/api/codex/models", (route) =>
    route.fulfill({ json: { models: [], source: "test" } }),
  );
  await page.goto("/");
  await expect(page.getByRole("separator", { name: label })).toHaveAttribute(
    "aria-valuetext",
    "374픽셀",
  );
});

test("sidebar drag persists across close and reload, while Escape and pointer cancellation restore its width", async ({
  page,
}) => {
  await drag(page, -180);
  await expect.poll(() => width(page)).toBe(554);
  await drag(page, -80, false);
  await expect.poll(() => width(page)).toBe(634);
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await expect.poll(() => width(page)).toBe(554);
  await drag(page, 70, false);
  await page
    .getByRole("separator", { name: label })
    .dispatchEvent("pointercancel", { pointerId: 1 });
  await page.mouse.up();
  await expect.poll(() => width(page)).toBe(554);
  await page.getByRole("button", { name: "AI 패널 닫기", exact: true }).click();
  await expect(panel(page)).toHaveCount(0);
  await page.getByRole("button", { name: "AI 패널 토글", exact: true }).click();
  await expect.poll(() => width(page)).toBe(554);
  await page.reload();
  await expect.poll(() => width(page)).toBe(554);
  await page.getByRole("separator", { name: label }).dblclick();
  await expect.poll(() => width(page)).toBe(374);
  expect(
    await page.evaluate(() => localStorage.getItem("lumen-assistant-width")),
  ).toBe("374");
});

test("sidebar keyboard resizing respects limits and adapts to window width without overwriting the preference", async ({
  page,
}) => {
  const handle = page.getByRole("separator", { name: label });
  await handle.focus();
  await page.keyboard.press("ArrowLeft");
  await expect.poll(() => width(page)).toBe(390);
  await page.keyboard.press("End");
  await expect.poll(() => width(page)).toBe(760);
  await page.setViewportSize({ width: 1100, height: 900 });
  await expect.poll(() => width(page)).toBe(562);
  expect(
    await page.evaluate(() => localStorage.getItem("lumen-assistant-width")),
  ).toBe("760");
  await page.setViewportSize({ width: 700, height: 900 });
  await expect(handle).toBeHidden();
  await expect.poll(() => width(page)).toBe(360);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await expect.poll(() => width(page)).toBe(760);
  await drag(page, 900);
  await expect.poll(() => width(page)).toBe(320);
  await expect(handle).toHaveAttribute("aria-valuenow", "320");
  await page.screenshot({ path: "/tmp/lumen-sidebar-minimum.png" });
  await handle.press("Home");
  await expect.poll(() => width(page)).toBe(374);
  await drag(page, -180);
  await page.screenshot({ path: "/tmp/lumen-sidebar-resized.png" });
});
