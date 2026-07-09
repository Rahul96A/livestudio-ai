/**
 * Model catalog — every AI model the platform can route to, with provider,
 * capabilities, context limits, and pricing (USD per million tokens).
 * Cost math is done in micro-USD integers to avoid float drift.
 */

export type ProviderId =
  | "openai"
  | "anthropic"
  | "google"
  | "deepseek"
  | "openrouter";

export interface ModelInfo {
  id: string;
  provider: ProviderId;
  /** Provider-side model name (differs from our id for openrouter models) */
  providerModelId: string;
  label: string;
  family: "gpt" | "claude" | "gemini" | "deepseek" | "llama" | "other";
  contextWindow: number;
  maxOutputTokens: number;
  supportsTools: boolean;
  supportsVision: boolean;
  supportsReasoning: boolean;
  inputPricePerMTokUsd: number;
  outputPricePerMTokUsd: number;
  /** Which plan tier unlocks this model */
  minPlan: "FREE" | "PRO" | "TEAM";
  /** Shown as the default pick in the model switcher */
  recommended?: boolean;
}

export const MODELS: Record<string, ModelInfo> = {
  // --- Anthropic ---
  "claude-sonnet-5": {
    id: "claude-sonnet-5",
    provider: "anthropic",
    providerModelId: "claude-sonnet-5",
    label: "Claude Sonnet 5",
    family: "claude",
    contextWindow: 200_000,
    maxOutputTokens: 64_000,
    supportsTools: true,
    supportsVision: true,
    supportsReasoning: true,
    inputPricePerMTokUsd: 3,
    outputPricePerMTokUsd: 15,
    minPlan: "FREE",
    recommended: true,
  },
  "claude-opus-4-8": {
    id: "claude-opus-4-8",
    provider: "anthropic",
    providerModelId: "claude-opus-4-8",
    label: "Claude Opus 4.8",
    family: "claude",
    contextWindow: 200_000,
    maxOutputTokens: 32_000,
    supportsTools: true,
    supportsVision: true,
    supportsReasoning: true,
    inputPricePerMTokUsd: 15,
    outputPricePerMTokUsd: 75,
    minPlan: "PRO",
  },
  "claude-haiku-4-5": {
    id: "claude-haiku-4-5",
    provider: "anthropic",
    providerModelId: "claude-haiku-4-5-20251001",
    label: "Claude Haiku 4.5",
    family: "claude",
    contextWindow: 200_000,
    maxOutputTokens: 16_000,
    supportsTools: true,
    supportsVision: true,
    supportsReasoning: false,
    inputPricePerMTokUsd: 0.8,
    outputPricePerMTokUsd: 4,
    minPlan: "FREE",
  },

  // --- OpenAI ---
  "gpt-4o": {
    id: "gpt-4o",
    provider: "openai",
    providerModelId: "gpt-4o",
    label: "GPT-4o",
    family: "gpt",
    contextWindow: 128_000,
    maxOutputTokens: 16_384,
    supportsTools: true,
    supportsVision: true,
    supportsReasoning: false,
    inputPricePerMTokUsd: 2.5,
    outputPricePerMTokUsd: 10,
    minPlan: "FREE",
  },
  "gpt-4o-mini": {
    id: "gpt-4o-mini",
    provider: "openai",
    providerModelId: "gpt-4o-mini",
    label: "GPT-4o mini",
    family: "gpt",
    contextWindow: 128_000,
    maxOutputTokens: 16_384,
    supportsTools: true,
    supportsVision: true,
    supportsReasoning: false,
    inputPricePerMTokUsd: 0.15,
    outputPricePerMTokUsd: 0.6,
    minPlan: "FREE",
  },
  "o3-mini": {
    id: "o3-mini",
    provider: "openai",
    providerModelId: "o3-mini",
    label: "o3-mini",
    family: "gpt",
    contextWindow: 200_000,
    maxOutputTokens: 100_000,
    supportsTools: true,
    supportsVision: false,
    supportsReasoning: true,
    inputPricePerMTokUsd: 1.1,
    outputPricePerMTokUsd: 4.4,
    minPlan: "PRO",
  },

  // --- Google ---
  "gemini-2-flash": {
    id: "gemini-2-flash",
    provider: "google",
    providerModelId: "gemini-2.0-flash",
    label: "Gemini 2.0 Flash",
    family: "gemini",
    contextWindow: 1_000_000,
    maxOutputTokens: 8_192,
    supportsTools: true,
    supportsVision: true,
    supportsReasoning: false,
    inputPricePerMTokUsd: 0.1,
    outputPricePerMTokUsd: 0.4,
    minPlan: "FREE",
  },
  "gemini-2-pro": {
    id: "gemini-2-pro",
    provider: "google",
    providerModelId: "gemini-2.0-pro-exp",
    label: "Gemini 2.0 Pro",
    family: "gemini",
    contextWindow: 2_000_000,
    maxOutputTokens: 8_192,
    supportsTools: true,
    supportsVision: true,
    supportsReasoning: false,
    inputPricePerMTokUsd: 1.25,
    outputPricePerMTokUsd: 5,
    minPlan: "PRO",
  },

  // --- DeepSeek ---
  "deepseek-chat": {
    id: "deepseek-chat",
    provider: "deepseek",
    providerModelId: "deepseek-chat",
    label: "DeepSeek V3",
    family: "deepseek",
    contextWindow: 64_000,
    maxOutputTokens: 8_192,
    supportsTools: true,
    supportsVision: false,
    supportsReasoning: false,
    inputPricePerMTokUsd: 0.27,
    outputPricePerMTokUsd: 1.1,
    minPlan: "FREE",
  },
  "deepseek-reasoner": {
    id: "deepseek-reasoner",
    provider: "deepseek",
    providerModelId: "deepseek-reasoner",
    label: "DeepSeek R1",
    family: "deepseek",
    contextWindow: 64_000,
    maxOutputTokens: 8_192,
    supportsTools: false,
    supportsVision: false,
    supportsReasoning: true,
    inputPricePerMTokUsd: 0.55,
    outputPricePerMTokUsd: 2.19,
    minPlan: "FREE",
  },

  // --- OpenRouter (Llama and others) ---
  "llama-3.3-70b": {
    id: "llama-3.3-70b",
    provider: "openrouter",
    providerModelId: "meta-llama/llama-3.3-70b-instruct",
    label: "Llama 3.3 70B",
    family: "llama",
    contextWindow: 131_072,
    maxOutputTokens: 8_192,
    supportsTools: true,
    supportsVision: false,
    supportsReasoning: false,
    inputPricePerMTokUsd: 0.12,
    outputPricePerMTokUsd: 0.3,
    minPlan: "FREE",
  },
  "llama-3.1-405b": {
    id: "llama-3.1-405b",
    provider: "openrouter",
    providerModelId: "meta-llama/llama-3.1-405b-instruct",
    label: "Llama 3.1 405B",
    family: "llama",
    contextWindow: 131_072,
    maxOutputTokens: 8_192,
    supportsTools: true,
    supportsVision: false,
    supportsReasoning: false,
    inputPricePerMTokUsd: 0.9,
    outputPricePerMTokUsd: 0.9,
    minPlan: "PRO",
  },
};

export const DEFAULT_MODEL_ID = "claude-sonnet-5";
export const MODEL_IDS = Object.keys(MODELS) as [string, ...string[]];

export function getModel(id: string): ModelInfo {
  const model = MODELS[id];
  if (!model) {
    throw new Error(`Unknown model id: ${id}`);
  }
  return model;
}

/** Cost in micro-USD (integer). 1 USD = 1_000_000 micro-USD. */
export function calcCostMicroUsd(
  modelId: string,
  inputTokens: number,
  outputTokens: number,
): bigint {
  const m = getModel(modelId);
  const inputMicro = Math.round((inputTokens * m.inputPricePerMTokUsd) / 1e6 * 1e6);
  const outputMicro = Math.round((outputTokens * m.outputPricePerMTokUsd) / 1e6 * 1e6);
  return BigInt(inputMicro) + BigInt(outputMicro);
}
