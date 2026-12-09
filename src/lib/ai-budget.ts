import { estimateTextTokens } from "./ai-context";

// A preflight estimate, not a provider tokenizer or an exact billing figure.
export function inputBudget(prompt: string, instructions: string, tools: string, hasImage: boolean,
  limit = 128_000, reserve = Math.min(8192, Math.floor(limit / 4))) {
  const textTokens = estimateTextTokens(prompt + instructions + tools);
  const imageAllowance = hasImage ? 8192 : 0;
  const estimatedInput = Math.ceil(textTokens * 1.15) + imageAllowance;
  return { textTokens, imageAllowance, estimatedInput, outputReserve: reserve, contextLimit: limit,
    fits: estimatedInput + reserve <= limit };
}

export function providerBudget(provider: "codex" | "claude" | "agy", model: string | undefined) {
  let limits: Record<string, unknown> = {};
  try { limits = JSON.parse(process.env.LUMEN_MODEL_CONTEXT_LIMITS || "{}"); } catch {}
  const override = limits[`${provider}:${model || "default"}`];
  const configured = Number(override ?? process.env.LUMEN_CONTEXT_TOKENS ?? 128000);
  return Number.isSafeInteger(configured) && configured >= 4096 && configured <= 4_000_000 ? configured : 128000;
}
