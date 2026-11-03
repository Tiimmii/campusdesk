import type {
  ChatMessage,
  ChatPart,
  ConversationOwner,
  LimitResult,
  LimiterPort,
  ModelEvent,
  ModelPort,
  ModelRequest,
  StorePort,
  ToolDeclaration,
  ToolOutcome,
  ToolRunner,
} from "../ports/types.ts";

// In-memory implementations of every port so the turn loop and the routes can
// be tested without the model provider or a database.

export type ModelScript = (request: ModelRequest) => ModelEvent[] | Error;

export class FakeModel implements ModelPort {
  requests: ModelRequest[] = [];
  private scripts: ModelScript[];
  delayMs: number;

  constructor(scripts: ModelScript[], delayMs = 0) {
    this.scripts = scripts;
    this.delayMs = delayMs;
  }

  async *stream(request: ModelRequest): AsyncIterable<ModelEvent> {
    this.requests.push(request);
    const script = this.scripts.shift();
    if (!script) throw new Error("FakeModel: no script left");
    const result = script(request);
    if (result instanceof Error) throw result;
    for (const event of result) {
      if (this.delayMs) await new Promise((r) => setTimeout(r, this.delayMs));
      if (request.signal?.aborted) {
        const abort = new Error("aborted");
        abort.name = "AbortError";
        throw abort;
      }
      yield event;
    }
  }
}

interface StoredMessage extends ChatMessage {
  conversationId: string;
  clientMessageId?: string;
  inputTokens?: number;
  outputTokens?: number;
}

export class FakeStore implements StorePort {
  conversations = new Map<
    string,
    { owner: ConversationOwner; streaming: boolean }
  >();
  messages: StoredMessage[] = [];
  private nextId = 1;

  async getOrCreateConversation(input: {
    owner: ConversationOwner;
    conversationId?: string;
  }) {
    if (input.conversationId) {
      const found = this.conversations.get(input.conversationId);
      if (!found) return null;
      const same =
        found.owner.surface === input.owner.surface &&
        found.owner.userProfileId === input.owner.userProfileId &&
        found.owner.anonSessionHash === input.owner.anonSessionHash &&
        found.owner.tenantId === input.owner.tenantId;
      return same ? { id: input.conversationId } : null;
    }
    const id = `00000000-0000-4000-8000-${String(this.nextId++).padStart(12, "0")}`;
    this.conversations.set(id, { owner: input.owner, streaming: false });
    return { id };
  }

  async claimStream(id: string) {
    const c = this.conversations.get(id);
    if (!c || c.streaming) return false;
    c.streaming = true;
    return true;
  }

  async releaseStream(id: string) {
    const c = this.conversations.get(id);
    if (c) c.streaming = false;
  }

  async insertUserMessage(input: {
    conversationId: string;
    clientMessageId: string;
    parts: ChatPart[];
  }) {
    const duplicate = this.messages.some(
      (m) =>
        m.conversationId === input.conversationId &&
        m.clientMessageId === input.clientMessageId,
    );
    if (duplicate) return { inserted: false };
    this.messages.push({
      conversationId: input.conversationId,
      clientMessageId: input.clientMessageId,
      role: "user",
      parts: input.parts,
    });
    return { inserted: true };
  }

  async appendMessage(input: {
    conversationId: string;
    role: "user" | "assistant";
    parts: ChatPart[];
    stopped?: boolean;
    inputTokens?: number;
    outputTokens?: number;
  }) {
    this.messages.push({ ...input });
  }

  async loadHistory(conversationId: string, limit: number) {
    return this.messages
      .filter((m) => m.conversationId === conversationId)
      .slice(-limit)
      .map(({ role, parts, stopped }) => ({ role, parts, stopped }));
  }
}

export class FakeLimiter implements LimiterPort {
  consumed = 0;
  usage: { inputTokens: number; outputTokens: number }[] = [];
  private result: LimitResult;
  constructor(result: LimitResult = { allowed: true, remainingToday: 10 }) {
    this.result = result;
  }
  async consume() {
    this.consumed += 1;
    return this.result;
  }
  async recordUsage(input: { inputTokens: number; outputTokens: number }) {
    this.usage.push(input);
  }
}

export class FakeTools implements ToolRunner {
  calls: { name: string; args: Record<string, unknown> }[] = [];
  private outcomes: Record<string, ToolOutcome>;
  private tools: ToolDeclaration[];
  constructor(
    outcomes: Record<string, ToolOutcome> = {},
    tools: ToolDeclaration[] = [],
  ) {
    this.outcomes = outcomes;
    this.tools = tools;
  }
  declarations() {
    return this.tools;
  }
  async run(name: string, args: Record<string, unknown>) {
    this.calls.push({ name, args });
    return (
      this.outcomes[name] ?? { ok: false as const, error: "not_found" as const }
    );
  }
}
