import { test, expect, type Page } from "@playwright/test";
import { PROMPTS, PROMPT_STORAGE_KEY } from "../src/lib/ai-prompts";
import type { AIRequest } from "../src/lib/types";

async function openSettings(page: Page) {
  await page.getByRole("button", { name: "설정", exact: true }).click();
  await page.getByRole("button", { name: "프롬프트 설정", exact: true }).click();
  return page.getByRole("dialog", { name: "프롬프트 설정", exact: true });
}
async function setup(page: Page, requests: AIRequest[] = []) {
  await page.route("**/api/codex/status", (route) => route.fulfill({ json: { installed: true, authenticated: true, message: "Test" } }));
  await page.route("**/api/codex/models", (route) => route.fulfill({ json: { models: [] } }));
  await page.route("**/api/codex", (route) => {
    requests.push(route.request().postDataJSON());
    return route.fulfill({ contentType: "application/x-ndjson", body: JSON.stringify({ type: "answer", text: "설정 검증 완료" }) + "\n" + JSON.stringify({ type: "done" }) + "\n" });
  });
  await page.goto("/");
  await expect(page.locator('[data-page="1"] .textLayer')).toBeVisible();
}

test("prompt defaults are editable, saved per feature, persistent, cancellable, and resettable", async ({ page }) => {
  const requests: AIRequest[] = [];
  await setup(page, requests);
  let dialog = await openSettings(page);
  const editor = dialog.getByRole("textbox");
  await expect(editor).toHaveValue(PROMPTS.common.text);
  await editor.fill("공통 사용자 지침");
  await dialog.getByRole("button", { name: "일반 질문", exact: true }).click();
  await expect(editor).toHaveValue(PROMPTS.chat.text);
  await editor.fill("질문 사용자 지침");
  await dialog.getByRole("button", { name: "Table 설명", exact: true }).click();
  await expect(editor).toHaveValue(PROMPTS.table.text);
  await page.screenshot({ path: "/tmp/lumen-prompt-settings.png" });
  await dialog.getByRole("button", { name: "프롬프트 저장" }).click();
  await page.getByRole("textbox", { name: "논문에 질문", exact: true }).fill("핵심 기여는?");
  await page.getByRole("button", { name: "질문 보내기", exact: true }).click();
  await expect(page.locator(".message.assistant").last()).toContainText("설정 검증 완료");
  expect(requests[0].prompt).toEqual({ profile: "chat", common: "공통 사용자 지침", task: "질문 사용자 지침" });
  expect(requests[0].retrievalSource).toBeDefined();
  await page.reload();
  dialog = await openSettings(page);
  await expect(dialog.getByRole("textbox")).toHaveValue("공통 사용자 지침");
  await dialog.getByRole("button", { name: /일반 질문/ }).click();
  await expect(dialog.getByRole("textbox")).toHaveValue("질문 사용자 지침");
  await dialog.getByRole("textbox").fill("저장하지 않을 변경");
  await dialog.getByRole("button", { name: "취소", exact: true }).click();
  dialog = await openSettings(page);
  await dialog.getByRole("button", { name: /일반 질문/ }).click();
  await expect(dialog.getByRole("textbox")).toHaveValue("질문 사용자 지침");
  await dialog.getByRole("button", { name: "이 항목 기본값 복원" }).click();
  await expect(dialog.getByRole("textbox")).toHaveValue(PROMPTS.chat.text);
  await dialog.getByRole("button", { name: "프롬프트 저장" }).click();
  expect(await page.evaluate((key) => JSON.parse(localStorage.getItem(key)!), PROMPT_STORAGE_KEY)).toEqual({ version: 1, overrides: { common: "공통 사용자 지침" } });
  dialog = await openSettings(page);
  await dialog.getByRole("button", { name: "전체 기본값 복원" }).click();
  await expect(dialog.getByRole("textbox")).toHaveValue(PROMPTS.common.text);
  await dialog.getByRole("button", { name: "프롬프트 저장" }).click();
  expect(await page.evaluate((key) => JSON.parse(localStorage.getItem(key)!), PROMPT_STORAGE_KEY)).toEqual({ version: 1, overrides: {} });
});

test("mobile prompt editor handles invalid drafts and storage failure without losing changes", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await setup(page);
  const dialog = await openSettings(page);
  await dialog.getByRole("textbox").fill("  ");
  await dialog.getByRole("button", { name: "일반 질문", exact: true }).click();
  await expect(dialog.getByRole("button", { name: "프롬프트 저장" })).toBeDisabled();
  await expect(dialog.getByRole("alert")).toContainText("공통 지침");
  await dialog.getByRole("button", { name: "전체 기본값 복원" }).click();
  await dialog.getByRole("textbox").fill("저장 실패에도 보존할 지침");
  await page.evaluate(() => {
    Storage.prototype.setItem = () => { throw new DOMException("full", "QuotaExceededError"); };
  });
  await dialog.getByRole("button", { name: "프롬프트 저장" }).click();
  await expect(dialog.getByRole("alert")).toContainText("저장하지 못했습니다");
  await expect(dialog.getByRole("textbox")).toHaveValue("저장 실패에도 보존할 지침");
  const box = (await dialog.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(390);
  const save = (await dialog.getByRole("button", { name: "프롬프트 저장" }).boundingBox())!;
  expect(save.y + save.height).toBeLessThanOrEqual(844);
  await page.screenshot({ path: "/tmp/lumen-prompt-settings-mobile.png" });
});
