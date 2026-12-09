import type { AIRequest, ReasoningEffort } from "./types";
export const FONT_GROUPS = [
  { id: "menu", label: "메뉴·툴바", min: 10, max: 18 },
  { id: "outline", label: "목차·그림 목록", min: 10, max: 18 },
  { id: "chat", label: "AI 채팅", min: 11, max: 22 },
  { id: "translation", label: "번역 본문", min: 12, max: 24 },
  { id: "notes", label: "노트", min: 11, max: 22 },
  { id: "explanation", label: "설명 창", min: 11, max: 22 },
] as const;
export type FontGroup = (typeof FONT_GROUPS)[number]["id"];
export const AI_PROVIDERS = {
  codex: { name: "Codex", label: "Codex", cli: "codex", api: "/api/codex", install: "npm install -g @openai/codex", login: "codex login", modelKey: "lumen-model" },
  agy: { name: "Google Antigravity (agy)", label: "Antigravity", cli: "agy", api: "/api/agy", install: "Antigravity CLI 설치", login: "agy", modelKey: "lumen-model-agy" },
  claude: { name: "Claude Code", label: "Claude", cli: "claude", api: "/api/claude", install: "npm install -g @anthropic-ai/claude-code", login: "claude auth login", modelKey: "lumen-model-claude" },
} as const;
export type AIProvider = keyof typeof AI_PROVIDERS;
export type ReaderPreferences = {
  aiProvider: AIProvider;
  codexFastMode: boolean;
  accent: string;
  fonts: Record<FontGroup, number>;
  reasoning: ReasoningEffort | "";
  translationModel: string;
  // Kept apart so switching providers never sends one provider's model to the other.
  agyTranslationModel: string;
  claudeTranslationModel: string;
  pdfHardwareAcceleration: boolean;
  detachedWindows: boolean;
};
export const DEFAULT_PREFERENCES: ReaderPreferences = {
  aiProvider: "codex",
  codexFastMode: false,
  accent: "#62666e",
  fonts: {
    menu: 12,
    outline: 12,
    chat: 13,
    translation: 14,
    notes: 13,
    explanation: 13,
  },
  reasoning: "",
  translationModel: "",
  agyTranslationModel: "",
  claudeTranslationModel: "",
  pdfHardwareAcceleration: false,
  detachedWindows: false,
};
export const EFFORT_LABELS: Record<ReasoningEffort, string> = {
  low: "Low · 빠르게",
  medium: "Medium · 균형",
  high: "High · 깊게",
  xhigh: "Extra high",
  max: "Max · 최대",
};
export const REASONING_EFFORTS = Object.keys(
  EFFORT_LABELS,
) as ReasoningEffort[];
export function isValidModel(model: unknown): model is string {
  return (
    typeof model === "string" &&
    (model === "" || /^[a-zA-Z0-9._:/-]{1,100}$/.test(model))
  );
}
export function translationModelOf(preferences: ReaderPreferences) {
  if (preferences.aiProvider === "agy") return preferences.agyTranslationModel;
  return preferences.aiProvider === "claude"
    ? preferences.claudeTranslationModel
    : preferences.translationModel;
}
export function getAISettings(
  model: string,
  preferences: ReaderPreferences,
  translation = false,
): Pick<AIRequest, "model" | "reasoning" | "fastMode"> {
  // An independent translation model uses its own configured default effort,
  // never the chat model's potentially incompatible reasoning override.
  const translationModel = translationModelOf(preferences);
  const speed = preferences.aiProvider === "codex" && preferences.codexFastMode ? { fastMode: true } : {};
  if (translation && translationModel) return { model: translationModel, ...speed };
  return {
    ...speed,
    ...(model ? { model } : {}),
    ...(preferences.reasoning ? { reasoning: preferences.reasoning } : {}),
  };
}
export function readPreferences(value: unknown): ReaderPreferences {
  const result = {
    ...DEFAULT_PREFERENCES,
    fonts: { ...DEFAULT_PREFERENCES.fonts },
  };
  if (!value || typeof value !== "object") return result;
  const saved = value as Partial<ReaderPreferences>;
  result.codexFastMode = saved.codexFastMode === true;
  if (typeof saved.accent === "string" && /^#[a-f\d]{6}$/i.test(saved.accent))
    result.accent = saved.accent;
  if (saved.reasoning && REASONING_EFFORTS.includes(saved.reasoning))
    result.reasoning = saved.reasoning;
  if (isValidModel(saved.translationModel))
    result.translationModel = saved.translationModel;
  if (isValidModel(saved.claudeTranslationModel))
    result.claudeTranslationModel = saved.claudeTranslationModel;
  if (isValidModel(saved.agyTranslationModel)) result.agyTranslationModel = saved.agyTranslationModel;
  if (saved.aiProvider === "agy" || saved.aiProvider === "claude" || saved.aiProvider === "codex")
    result.aiProvider = saved.aiProvider;
  if (typeof saved.pdfHardwareAcceleration === "boolean")
    result.pdfHardwareAcceleration = saved.pdfHardwareAcceleration;
  if (typeof saved.detachedWindows === "boolean")
    result.detachedWindows = saved.detachedWindows;
  for (const group of FONT_GROUPS) {
    const font = saved.fonts?.[group.id];
    if (typeof font === "number" && Number.isFinite(font))
      result.fonts[group.id] = Math.min(group.max, Math.max(group.min, font));
  }
  return result;
}
