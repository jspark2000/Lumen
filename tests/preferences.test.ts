import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_PREFERENCES,
  getAISettings,
  isValidModel,
  readPreferences,
} from "../src/lib/preferences";

test("PDF hardware acceleration defaults off and restores only explicit booleans", () => {
  assert.equal(DEFAULT_PREFERENCES.pdfHardwareAcceleration, false);
  assert.equal(readPreferences({ accent: "#4775b4" }).pdfHardwareAcceleration, false);
  for (const value of [true, false])
    assert.equal(readPreferences({ pdfHardwareAcceleration: value }).pdfHardwareAcceleration, value);
  for (const value of ["true", "false", 1, 0, null, [], {}])
    assert.equal(readPreferences({ pdfHardwareAcceleration: value }).pdfHardwareAcceleration, false);
});

test("old reader preferences preserve translation inheritance and unrelated settings", () => {
  const restored = readPreferences({
    accent: "#4775b4",
    reasoning: "high",
    fonts: { translation: 19 },
  });
  assert.equal(restored.translationModel, "");
  assert.equal(restored.accent, "#4775b4");
  assert.equal(restored.fonts.translation, 19);
  assert.equal(restored.reasoning, "high");
  assert.deepEqual(getAISettings("chat-model", restored, true), {
    model: "chat-model",
    reasoning: "high",
  });
  assert.deepEqual(getAISettings("", DEFAULT_PREFERENCES, true), {});
});

test("independent translation models never inherit a chat-only reasoning override", () => {
  const preferences = readPreferences({
    translationModel: "translation-model",
    reasoning: "max",
  });
  assert.deepEqual(getAISettings("chat-model", preferences, true), {
    model: "translation-model",
  });
  assert.deepEqual(getAISettings("chat-model", preferences), {
    model: "chat-model",
    reasoning: "max",
  });
  assert.equal(preferences.reasoning, "max");
});

test("translation model names restore only safe bounded identifiers", () => {
  for (const model of [
    "",
    "gpt-6-luna",
    "provider/custom-v2:fast",
    "x".repeat(100),
  ]) {
    assert.ok(isValidModel(model));
    assert.equal(
      readPreferences({ translationModel: model }).translationModel,
      model,
    );
  }
  for (const model of [
    "invalid model --flag",
    'model";command',
    "x".repeat(101),
    123,
    null,
    {},
    ["model"],
  ]) {
    assert.ok(!isValidModel(model));
    assert.equal(
      readPreferences({ translationModel: model }).translationModel,
      "",
    );
  }
});

test("detached windows are opt-in and accept only stored booleans", () => {
  assert.equal(DEFAULT_PREFERENCES.detachedWindows, false);
  assert.equal(readPreferences({ detachedWindows: true }).detachedWindows, true);
  for (const detachedWindows of [undefined, false, "true", 1, null, {}])
    assert.equal(readPreferences({ detachedWindows }).detachedWindows, false);
});

test("Codex fast mode is opt-in, including for an independent translation model", () => {
  assert.equal(readPreferences({codexFastMode:"true"}).codexFastMode, false);
  const prefs = readPreferences({codexFastMode:true, translationModel:"translation"});
  assert.deepEqual(getAISettings("", prefs, true), {model:"translation", fastMode:true});
  for (const aiProvider of ["agy", "claude"] as const)
    assert.equal(getAISettings("", {...prefs, aiProvider}).fastMode, undefined);
});
