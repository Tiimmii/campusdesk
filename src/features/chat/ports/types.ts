// Ports and shared shapes for the chat core (AD-3). Nothing here imports
// from the rest of the app: the core depends on these, adapters implement them.

export type ChatSurface = "landing" | "school";

export type ChatPart =
  | { type: "text"; text: string }
  | {
      type: "tool_call";
      id: string;
      name: string;
      args: Record<string, unknown>;
      // Provider-specific data that must travel back with the call, such as
      // Gemini's thought signature. Opaque to the core.
      providerMeta?: Record<string, unknown>;
    }
  | { type: "tool_result"; id: string; name: string; result: unknown };

export type ChatRole = "user" | "assistant";

export interface ChatMessage {
  role: ChatRole;
  parts: ChatPart[];
  stopped?: boolean;
}

export interface ToolDeclaration {
  name: string;
  description: string;
  // JSON Schema for the arguments. Never contains a tenant or user id (AD-8).
  parameters: Record<string, unknown>;
}

export type ToolOutcome =
  | { ok: true; data: unknown; link?: { href: string; label: string } }
  | { ok: false; error: "not_permitted" | "not_found" | "unavailable" };

export interface ToolRunner {
  declarations(): ToolDeclaration[];
  run(name: string, args: Record<string, unknown>): Promise<ToolOutcome>;
}

export interface ModelRequest {
  system: string;
  messages: ChatMessage[];
  tools: ToolDeclaration[];
  maxOutputTokens: number;
  signal?: AbortSignal;
}

export type ModelEvent =
  | { type: "text"; text: string }
  | {
      type: "tool_call";
      id: string;
      name: string;
      args: Record<string, unknown>;
      providerMeta?: Record<string, unknown>;
    }
  | { type: "done"; inputTokens: number; outputTokens: number };

export interface ModelPort {
  stream(request: ModelRequest): AsyncIterable<ModelEvent>;
}

export type LimitResult =
  | { allowed: true; remainingToday?: number; resetAt?: string }
  | {
      allowed: false;
      reason: "limit" | "cap" | "rate" | "off" | "invalid";
      resetAt?: string;
    };

export interface LimiterPort {
  consume(input: {
    surface: ChatSurface;
    actorKey: string;
    actorKind: "anon" | "user";
  }): Promise<LimitResult>;
  recordUsage(input: {
    surface: ChatSurface;
    inputTokens: number;
    outputTokens: number;
  }): Promise<void>;
}

export interface ConversationOwner {
  surface: ChatSurface;
  tenantId?: string;
  userProfileId?: string;
  anonSessionHash?: string;
}

export interface StorePort {
  // Returns null when conversationId exists but is not owned by this owner.
  getOrCreateConversation(input: {
    owner: ConversationOwner;
    conversationId?: string;
    expiresAt?: string;
  }): Promise<{ id: string } | null>;
  claimStream(conversationId: string): Promise<boolean>;
  releaseStream(conversationId: string): Promise<void>;
  // inserted=false means this client message id was already stored (a retry).
  insertUserMessage(input: {
    conversationId: string;
    clientMessageId: string;
    parts: ChatPart[];
  }): Promise<{ inserted: boolean }>;
  appendMessage(input: {
    conversationId: string;
    role: ChatRole;
    parts: ChatPart[];
    stopped?: boolean;
    inputTokens?: number;
    outputTokens?: number;
  }): Promise<void>;
  loadHistory(conversationId: string, limit: number): Promise<ChatMessage[]>;
}

export interface RetrievedChunk {
  slug: string;
  title: string;
  body: string;
}

export type ChatErrorCode =
  | "limit"
  | "cap"
  | "off"
  | "busy"
  | "overloaded"
  | "unauthorised"
  | "model"
  | "invalid";

export type SseEvent =
  | {
      event: "meta";
      data: {
        conversationId: string;
        remainingToday?: number;
        sources?: { slug: string; title: string }[];
      };
    }
  | { event: "delta"; data: { text: string } }
  | {
      event: "tool";
      data: {
        name: string;
        status: "running" | "done" | "denied";
        link?: { href: string; label: string };
      };
    }
  | { event: "done"; data: { inputTokens: number; outputTokens: number } }
  | {
      event: "error";
      data: { code: ChatErrorCode; message: string; resetAt?: string };
    };

export interface ChatProfile {
  id: ChatSurface;
  systemPrompt: string;
  maxOutputTokens: number;
  maxToolRounds: number;
  historyMessages: number;
  historyTokens: number;
  retrieve?: (query: string) => Promise<RetrievedChunk[]>;
}
