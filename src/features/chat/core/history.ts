import type { ChatMessage } from "../ports/types.ts";

// A cheap, provider-free estimate: roughly four characters per token.
export function estimateTokens(message: ChatMessage): number {
  return Math.ceil(JSON.stringify(message.parts).length / 4);
}

function startsAtTurn(message: ChatMessage): boolean {
  return (
    message.role === "user" &&
    message.parts.some((part) => part.type === "text")
  );
}

// Keeps the newest messages within the message and token caps (AD-2), then
// moves the start forward to a real user turn so a tool result is never
// orphaned from the call that produced it.
export function trimHistory(
  messages: ChatMessage[],
  limits: { maxMessages: number; maxTokens: number },
): ChatMessage[] {
  const kept: ChatMessage[] = [];
  let tokens = 0;
  for (let i = messages.length - 1; i >= 0; i--) {
    if (kept.length >= limits.maxMessages) break;
    const cost = estimateTokens(messages[i]);
    if (kept.length > 0 && tokens + cost > limits.maxTokens) break;
    kept.unshift(messages[i]);
    tokens += cost;
  }
  while (kept.length > 0 && !startsAtTurn(kept[0])) kept.shift();
  return kept;
}
