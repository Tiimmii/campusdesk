import type { ChatPart } from "../ports/types.ts";

// The text a person would read from a stored message: its text parts only
// (tool calls and results are never shown).
export function partsText(parts: ChatPart[], separator = "") {
  return parts
    .filter((part) => part.type === "text")
    .map((part) => (part as { text: string }).text)
    .join(separator);
}
