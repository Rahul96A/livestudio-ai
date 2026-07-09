import { getModel } from "@livestudio/shared/models";
import { errors } from "@livestudio/shared/errors";
import { AnthropicProvider } from "./providers/anthropic";
import { GoogleProvider } from "./providers/google";
import { OpenAiCompatibleProvider } from "./providers/openai-compatible";
import type { ChatProvider } from "./types";

/**
 * Lazily constructs one provider client per process. API keys come from
 * the environment; a missing key surfaces as a clean PROVIDER_ERROR the
 * first time a model of that provider is requested.
 */

const cache = new Map<string, ChatProvider>();

function requireEnv(name: string, provider: string): string {
  const value = process.env[name];
  if (!value) {
    throw errors.provider(provider, `${name} is not configured on the server`);
  }
  return value;
}

export function providerForModel(modelId: string): ChatProvider {
  const model = getModel(modelId);
  const existing = cache.get(model.provider);
  if (existing) return existing;

  let provider: ChatProvider;
  switch (model.provider) {
    case "anthropic":
      provider = new AnthropicProvider(requireEnv("ANTHROPIC_API_KEY", "anthropic"));
      break;
    case "openai":
      provider = new OpenAiCompatibleProvider({
        id: "openai",
        baseUrl: "https://api.openai.com/v1",
        apiKey: requireEnv("OPENAI_API_KEY", "openai"),
      });
      break;
    case "deepseek":
      provider = new OpenAiCompatibleProvider({
        id: "deepseek",
        baseUrl: "https://api.deepseek.com/v1",
        apiKey: requireEnv("DEEPSEEK_API_KEY", "deepseek"),
      });
      break;
    case "openrouter":
      provider = new OpenAiCompatibleProvider({
        id: "openrouter",
        baseUrl: "https://openrouter.ai/api/v1",
        apiKey: requireEnv("OPENROUTER_API_KEY", "openrouter"),
        extraHeaders: {
          "HTTP-Referer": process.env.NEXT_PUBLIC_APP_URL ?? "https://livestudio.ai",
          "X-Title": "LiveStudio AI",
        },
      });
      break;
    case "google":
      provider = new GoogleProvider(requireEnv("GOOGLE_GENERATIVE_AI_API_KEY", "google"));
      break;
  }
  cache.set(model.provider, provider);
  return provider;
}
