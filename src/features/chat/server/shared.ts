import { ERROR_MESSAGES } from "../core/guards.ts";
import { encodeSse } from "../core/sse.ts";
import type { ChatErrorCode } from "../ports/types.ts";

export const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function sseHeaders(setCookie?: string): HeadersInit {
  return {
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-store, no-transform",
    Connection: "keep-alive",
    "X-Accel-Buffering": "no",
    ...(setCookie ? { "Set-Cookie": setCookie } : {}),
  };
}

// Every refusal is an SSE `error` event so the client has one path to handle.
export function errorStream(code: ChatErrorCode, setCookie?: string) {
  return new Response(
    encodeSse({
      event: "error",
      data: { code, message: ERROR_MESSAGES[code] },
    }),
    { status: 200, headers: sseHeaders(setCookie) },
  );
}

export interface ChatBody {
  message: unknown;
  conversationId: string | undefined;
  clientMessageId: string;
}

// The one place a chat request body is read. Anything malformed is null.
export function parseChatBody(raw: string): ChatBody | null {
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!body || typeof body !== "object") return null;
  const { message, conversationId, clientMessageId } = body as Record<
    string,
    unknown
  >;
  return {
    message,
    conversationId:
      typeof conversationId === "string" && UUID.test(conversationId)
        ? conversationId
        : undefined,
    clientMessageId:
      typeof clientMessageId === "string" && clientMessageId.length <= 64
        ? clientMessageId
        : "",
  };
}
