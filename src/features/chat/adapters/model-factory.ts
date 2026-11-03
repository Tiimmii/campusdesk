import "server-only";

import type { ModelPort } from "../ports/types.ts";
import { createGeminiModel } from "./gemini.ts";
import { createDevModel } from "../testing/dev-model.ts";

export const DEFAULT_CHAT_MODEL = "gemini-3.5-flash-lite";

// The only place the provider key is read (AD-1). Provider and model come
// from the environment so either can change without touching the core.
export function createChatModel(
  env: Record<string, string | undefined> = process.env,
): ModelPort {
  const provider = env.CHAT_PROVIDER ?? "gemini";
  if (provider === "fake" && env.NODE_ENV !== "production") {
    return createDevModel();
  }
  if (provider !== "gemini") {
    throw new Error(`Unsupported CHAT_PROVIDER "${provider}".`);
  }
  const apiKey = env.GEMINI_API_KEY;
  if (!apiKey) throw new Error("GEMINI_API_KEY is not set.");
  return createGeminiModel({
    apiKey,
    model: env.CHAT_MODEL || DEFAULT_CHAT_MODEL,
  });
}
