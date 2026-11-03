import type { ChatErrorCode, ChatSurface } from "../ports/types.ts";

export const MAX_MESSAGE_CHARS = 1000;
export const MAX_BODY_BYTES = 4096;

export const ERROR_MESSAGES: Record<ChatErrorCode, string> = {
  limit: "You've reached today's limit. It resets tomorrow.",
  cap: "The assistant is resting for today. Try again tomorrow.",
  off: "The assistant is turned off.",
  busy: "Still answering your last message. One moment.",
  overloaded: "The assistant is busy right now. Try again in a minute.",
  unauthorised: "Sign in to use the assistant.",
  model: "That didn't go through. Your message is still here, try again.",
  invalid: "That message can't be sent. Check it and try again.",
};

export function validateMessageText(text: unknown): string | null {
  if (typeof text !== "string") return null;
  const trimmed = text.trim();
  if (trimmed.length === 0 || trimmed.length > MAX_MESSAGE_CHARS) return null;
  return trimmed;
}

export function bodyTooLarge(rawBody: string): boolean {
  return new TextEncoder().encode(rawBody).length > MAX_BODY_BYTES;
}

// First layer of the kill switches (AD-6): the environment. The database
// switch is applied inside chat_consume_budget.
export function switchedOffByEnv(
  surface: ChatSurface,
  env: Record<string, string | undefined>,
): boolean {
  const name =
    surface === "landing" ? "CHAT_LANDING_ENABLED" : "CHAT_SCHOOL_ENABLED";
  return env[name]?.trim().toLowerCase() === "false";
}
