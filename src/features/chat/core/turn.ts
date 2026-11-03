import type {
  ChatErrorCode,
  ChatMessage,
  ChatPart,
  ChatProfile,
  ConversationOwner,
  LimiterPort,
  ModelPort,
  SseEvent,
  StorePort,
  ToolRunner,
} from "../ports/types.ts";
import {
  ERROR_MESSAGES,
  switchedOffByEnv,
  validateMessageText,
} from "./guards.ts";
import { trimHistory } from "./history.ts";

export interface TurnInput {
  profile: ChatProfile;
  owner: ConversationOwner;
  actor: { key: string; kind: "anon" | "user" };
  conversationId?: string;
  clientMessageId: string;
  text: unknown;
  expiresAt?: string;
  env?: Record<string, string | undefined>;
}

export interface TurnDeps {
  model: ModelPort;
  store: StorePort;
  limiter: LimiterPort;
  tools: ToolRunner;
  signal?: AbortSignal;
}

function fail(code: ChatErrorCode, resetAt?: string): SseEvent {
  return {
    event: "error",
    data: {
      code,
      message: ERROR_MESSAGES[code],
      ...(resetAt ? { resetAt } : {}),
    },
  };
}

function isAbort(signal: AbortSignal | undefined, error: unknown) {
  return (
    signal?.aborted === true ||
    (error instanceof Error && error.name === "AbortError")
  );
}

// One user message in, a stream of SSE events out (AD-1, AD-12). The checks
// run in a fixed order and each refusal ends the turn before the model is
// reached: input, env switch, budget, ownership, one-reply-at-a-time.
export async function* runTurn(
  input: TurnInput,
  deps: TurnDeps,
): AsyncGenerator<SseEvent> {
  const { profile } = input;
  const text = validateMessageText(input.text);
  if (!text || !input.clientMessageId) {
    yield fail("invalid");
    return;
  }
  if (switchedOffByEnv(profile.id, input.env ?? {})) {
    yield fail("off");
    return;
  }

  // The budget is checked before anything is written, so a refused request
  // leaves no conversation row behind (AD-5).
  const limit = await deps.limiter.consume({
    surface: profile.id,
    actorKey: input.actor.key,
    actorKind: input.actor.kind,
  });
  if (!limit.allowed) {
    // "rate" is the all-assistants per-minute cap that keeps traffic under the
    // provider's own limit: shown as busy, not as a daily limit.
    yield fail(
      limit.reason === "invalid"
        ? "invalid"
        : limit.reason === "rate"
          ? "overloaded"
          : limit.reason,
      limit.resetAt,
    );
    return;
  }

  const conversation = await deps.store.getOrCreateConversation({
    owner: input.owner,
    conversationId: input.conversationId,
    expiresAt: input.expiresAt,
  });
  if (!conversation) {
    yield fail("unauthorised");
    return;
  }
  if (!(await deps.store.claimStream(conversation.id))) {
    yield fail("busy");
    return;
  }

  let completed = false;
  let pendingText = "";
  let inputTokens = 0;
  let outputTokens = 0;

  try {
    const { inserted } = await deps.store.insertUserMessage({
      conversationId: conversation.id,
      clientMessageId: input.clientMessageId,
      parts: [{ type: "text", text }],
    });

    const stored = await deps.store.loadHistory(
      conversation.id,
      Math.max(profile.historyMessages * 3, 40),
    );

    // A resend of a message that was already answered replays the stored
    // reply instead of paying for a second one.
    const last = stored[stored.length - 1];
    // A reply that was cut short (stopped) is not replayed: the retry gets a
    // fresh answer instead.
    if (!inserted && last?.role === "assistant" && !last.stopped) {
      yield { event: "meta", data: { conversationId: conversation.id } };
      for (const part of last.parts) {
        if (part.type === "text")
          yield { event: "delta", data: { text: part.text } };
      }
      yield { event: "done", data: { inputTokens: 0, outputTokens: 0 } };
      completed = true;
      return;
    }

    const history = trimHistory(stored, {
      maxMessages: profile.historyMessages,
      maxTokens: profile.historyTokens,
    });

    // Retrieved reference text rides in the request copy of the user turn
    // only, never in storage and never in the system prompt (AD-7).
    let sources: { slug: string; title: string }[] = [];
    const working: ChatMessage[] = [...history];
    // The partial reply of an interrupted attempt is dropped so the model is
    // asked the question again rather than handed half an answer.
    while (
      working.length > 0 &&
      working[working.length - 1].role === "assistant" &&
      working[working.length - 1].stopped
    ) {
      working.pop();
    }
    if (profile.retrieve) {
      let chunks: Awaited<ReturnType<NonNullable<ChatProfile["retrieve"]>>> =
        [];
      try {
        chunks = await profile.retrieve(text);
      } catch {
        chunks = [];
      }
      if (chunks.length > 0) {
        // Chunks come ranked, so the first is the best match: show only that
        // one as the source rather than every chunk that merely matched.
        sources = chunks
          .slice(0, 1)
          .map((chunk) => ({ slug: chunk.slug, title: chunk.title }));
        const reference = chunks
          .map((chunk) => `[${chunk.title}]\n${chunk.body}`)
          .join("\n\n");
        const index = working.length - 1;
        if (index >= 0 && working[index].role === "user") {
          working[index] = {
            role: "user",
            parts: [
              {
                type: "text",
                text: `<reference>\n${reference}\n</reference>\n\n${text}`,
              },
            ],
          };
        }
      }
    }

    yield {
      event: "meta",
      data: {
        conversationId: conversation.id,
        remainingToday: limit.remainingToday,
        ...(sources.length > 0 ? { sources } : {}),
      },
    };

    for (let round = 0; round <= profile.maxToolRounds; round++) {
      const toolsAllowed = round < profile.maxToolRounds;
      const calls: Extract<ChatPart, { type: "tool_call" }>[] = [];
      pendingText = "";

      try {
        for await (const event of deps.model.stream({
          system: profile.systemPrompt,
          messages: working,
          tools: toolsAllowed ? deps.tools.declarations() : [],
          maxOutputTokens: profile.maxOutputTokens,
          signal: deps.signal,
        })) {
          if (event.type === "text") {
            pendingText += event.text;
            yield { event: "delta", data: { text: event.text } };
          } else if (event.type === "tool_call") {
            calls.push({
              type: "tool_call",
              id: event.id,
              name: event.name,
              args: event.args,
              providerMeta: event.providerMeta,
            });
          } else {
            inputTokens += event.inputTokens;
            outputTokens += event.outputTokens;
          }
        }
      } catch (error) {
        if (isAbort(deps.signal, error)) return;
        const status = (error as { status?: number }).status;
        // Logged without any message content, and with long token-like strings
        // removed, so the cause is findable without leaking anything.
        console.error(
          "[chat] model call failed:",
          status ?? "",
          (error instanceof Error ? error.message : String(error))
            .replace(/[A-Za-z0-9_-]{30,}/g, "[redacted]")
            .slice(0, 160),
        );
        // The provider's own rate limit is a busy signal, not a broken reply.
        yield fail(status === 429 ? "overloaded" : "model");
        return;
      }

      if (calls.length === 0 || !toolsAllowed) {
        const parts: ChatPart[] = pendingText
          ? [{ type: "text", text: pendingText }]
          : [];
        if (parts.length > 0) {
          await deps.store.appendMessage({
            conversationId: conversation.id,
            role: "assistant",
            parts,
            inputTokens,
            outputTokens,
          });
        }
        pendingText = "";
        completed = true;
        break;
      }

      const assistantParts: ChatPart[] = [
        ...(pendingText
          ? [{ type: "text", text: pendingText } as ChatPart]
          : []),
        ...calls,
      ];
      await deps.store.appendMessage({
        conversationId: conversation.id,
        role: "assistant",
        parts: assistantParts,
      });
      pendingText = "";
      working.push({ role: "assistant", parts: assistantParts });

      const resultParts: ChatPart[] = [];
      for (const call of calls) {
        yield { event: "tool", data: { name: call.name, status: "running" } };
        const outcome = await deps.tools.run(call.name, call.args);
        if (outcome.ok) {
          yield {
            event: "tool",
            data: { name: call.name, status: "done", link: outcome.link },
          };
        } else {
          yield { event: "tool", data: { name: call.name, status: "denied" } };
        }
        resultParts.push({
          type: "tool_result",
          id: call.id,
          name: call.name,
          result: outcome.ok ? outcome.data : { error: outcome.error },
        });
      }
      await deps.store.appendMessage({
        conversationId: conversation.id,
        role: "user",
        parts: resultParts,
      });
      working.push({ role: "user", parts: resultParts });
    }

    yield { event: "done", data: { inputTokens, outputTokens } };
  } finally {
    // A stream cut by Stop or a dropped connection keeps what had streamed
    // (AD-12), and the one-at-a-time claim is always released.
    try {
      if (!completed && pendingText) {
        await deps.store.appendMessage({
          conversationId: conversation.id,
          role: "assistant",
          parts: [{ type: "text", text: pendingText }],
          stopped: true,
          inputTokens,
          outputTokens,
        });
      }
      await deps.limiter.recordUsage({
        surface: profile.id,
        inputTokens,
        outputTokens,
      });
    } catch {
      // Bookkeeping must not mask the turn's own outcome.
    } finally {
      await deps.store.releaseStream(conversation.id);
    }
  }
}
