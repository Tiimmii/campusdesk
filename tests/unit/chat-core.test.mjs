import test from "node:test";
import assert from "node:assert/strict";

// Epic 1 (AI chat foundation): the turn loop, history trimming, SSE encoding
// and the guards, run against in-memory fakes so no provider or database is
// involved.
const { runTurn } = await import("../../src/features/chat/core/turn.ts");
const { trimHistory } = await import("../../src/features/chat/core/history.ts");
const { encodeSse } = await import("../../src/features/chat/core/sse.ts");
const { validateMessageText, bodyTooLarge, switchedOffByEnv } =
  await import("../../src/features/chat/core/guards.ts");
const { toGeminiContents } =
  await import("../../src/features/chat/adapters/gemini.ts");
const { FakeModel, FakeStore, FakeLimiter, FakeTools } =
  await import("../../src/features/chat/testing/fakes.ts");

const profile = {
  id: "landing",
  systemPrompt: "You are the CampusDesk assistant.",
  maxOutputTokens: 400,
  maxToolRounds: 2,
  historyMessages: 12,
  historyTokens: 6000,
};
const owner = { surface: "landing", anonSessionHash: "hash-a" };
const actor = { key: "actor-a", kind: "anon" };

const C1 = "00000000-0000-4000-8000-000000000001";
const text = (t) => ({ type: "text", text: t });
const reply =
  (...chunks) =>
  () => [
    ...chunks.map((c) => ({ type: "text", text: c })),
    { type: "done", inputTokens: 100, outputTokens: 20 },
  ];

async function collect(gen) {
  const events = [];
  for await (const e of gen) events.push(e);
  return events;
}

function make({ scripts, limiter, tools, store } = {}) {
  return {
    model: new FakeModel(scripts ?? [reply("Hello", " there")]),
    store: store ?? new FakeStore(),
    limiter: limiter ?? new FakeLimiter(),
    tools: tools ?? new FakeTools(),
  };
}

function input(overrides = {}) {
  return {
    profile,
    owner,
    actor,
    clientMessageId: "m1",
    text: "hi",
    ...overrides,
  };
}

test("a turn streams deltas, saves both messages and records usage", async () => {
  const deps = make();
  const events = await collect(runTurn(input(), deps));
  assert.deepEqual(
    events.map((e) => e.event),
    ["meta", "delta", "delta", "done"],
  );
  assert.equal(events[0].data.conversationId, C1);
  assert.deepEqual(events[3].data, { inputTokens: 100, outputTokens: 20 });
  const saved = deps.store.messages.map((m) => [m.role, m.parts[0].text]);
  assert.deepEqual(saved, [
    ["user", "hi"],
    ["assistant", "Hello there"],
  ]);
  assert.equal(deps.limiter.usage.length, 1);
  assert.equal(deps.store.conversations.get(C1).streaming, false);
});

test("the next turn replays earlier messages so the model keeps context", async () => {
  const deps = make({ scripts: [reply("One"), reply("Two")] });
  const first = await collect(runTurn(input(), deps));
  const conversationId = first[0].data.conversationId;
  await collect(
    runTurn(
      input({ conversationId, clientMessageId: "m2", text: "and fees?" }),
      deps,
    ),
  );
  const sent = deps.model.requests[1].messages.map((m) => [
    m.role,
    m.parts[0].text,
  ]);
  assert.deepEqual(sent, [
    ["user", "hi"],
    ["assistant", "One"],
    ["user", "and fees?"],
  ]);
});

test("invalid input is refused before anything is stored or spent", async () => {
  for (const bad of ["", "   ", "x".repeat(1001), 42, null]) {
    const deps = make();
    const events = await collect(runTurn(input({ text: bad }), deps));
    assert.equal(events[0].data.code, "invalid");
    assert.equal(deps.limiter.consumed, 0);
    assert.equal(deps.store.conversations.size, 0);
  }
});

test("the env switch turns a surface off without reaching the limiter", async () => {
  const deps = make();
  const events = await collect(
    runTurn(input({ env: { CHAT_LANDING_ENABLED: "false" } }), deps),
  );
  assert.equal(events[0].data.code, "off");
  assert.equal(deps.limiter.consumed, 0);
  assert.equal(deps.model.requests.length, 0);
});

test("limit, cap and off from the budget RPC end the turn without a model call", async () => {
  for (const reason of ["limit", "cap", "off"]) {
    const deps = make({
      limiter: new FakeLimiter({
        allowed: false,
        reason,
        resetAt: "2026-11-04T00:00:00Z",
      }),
    });
    const events = await collect(runTurn(input(), deps));
    assert.equal(events.length, 1);
    assert.equal(events[0].data.code, reason);
    assert.equal(events[0].data.resetAt, "2026-11-04T00:00:00Z");
    assert.equal(deps.model.requests.length, 0);
    assert.equal(deps.store.messages.length, 0);
    // a refused request leaves nothing behind in the database
    assert.equal(deps.store.conversations.size, 0);
  }
});

test("a conversation owned by someone else is unauthorised", async () => {
  const deps = make();
  const first = await collect(runTurn(input(), deps));
  const stolen = await collect(
    runTurn(
      input({
        owner: { surface: "landing", anonSessionHash: "someone-else" },
        conversationId: first[0].data.conversationId,
      }),
      deps,
    ),
  );
  assert.equal(stolen[0].data.code, "unauthorised");
});

test("only one reply streams per conversation at a time", async () => {
  const deps = make();
  const first = await collect(runTurn(input(), deps));
  const conversationId = first[0].data.conversationId;
  assert.equal(await deps.store.claimStream(conversationId), true);
  const second = await collect(
    runTurn(input({ conversationId, clientMessageId: "m2" }), deps),
  );
  assert.equal(second[0].data.code, "busy");
});

test("a tool call runs, its result goes back, and the answer streams", async () => {
  const tools = new FakeTools(
    {
      list_modules: {
        ok: true,
        data: { modules: ["admissions"] },
        link: { href: "/request-access", label: "Request access" },
      },
    },
    [
      {
        name: "list_modules",
        description: "x",
        parameters: { type: "object" },
      },
    ],
  );
  const deps = make({
    tools,
    scripts: [
      () => [
        { type: "tool_call", id: "c1", name: "list_modules", args: {} },
        { type: "done", inputTokens: 50, outputTokens: 5 },
      ],
      reply("We cover admissions."),
    ],
  });
  const events = await collect(runTurn(input(), deps));
  assert.deepEqual(
    events.map((e) => e.event),
    ["meta", "tool", "tool", "delta", "done"],
  );
  assert.equal(events[2].data.status, "done");
  assert.equal(events[2].data.link.href, "/request-access");
  assert.deepEqual(events[4].data, { inputTokens: 150, outputTokens: 25 });
  const second = deps.model.requests[1].messages;
  assert.equal(second[second.length - 1].parts[0].type, "tool_result");
  assert.deepEqual(second[second.length - 1].parts[0].result, {
    modules: ["admissions"],
  });
});

test("a denied tool reaches the model only as a typed error", async () => {
  const tools = new FakeTools(
    { get_fees: { ok: false, error: "not_permitted" } },
    [{ name: "get_fees", description: "x", parameters: { type: "object" } }],
  );
  const deps = make({
    tools,
    scripts: [
      () => [
        { type: "tool_call", id: "c1", name: "get_fees", args: {} },
        { type: "done", inputTokens: 1, outputTokens: 1 },
      ],
      reply("Your role does not include that."),
    ],
  });
  const events = await collect(runTurn(input(), deps));
  assert.equal(events[2].data.status, "denied");
  const result = deps.model.requests[1].messages.at(-1).parts[0].result;
  assert.deepEqual(result, { error: "not_permitted" });
});

test("tool rounds are capped and the last round offers no tools", async () => {
  const call = () => [
    { type: "tool_call", id: "c", name: "t", args: {} },
    { type: "done", inputTokens: 1, outputTokens: 1 },
  ];
  const tools = new FakeTools({ t: { ok: true, data: {} } }, [
    { name: "t", description: "x", parameters: { type: "object" } },
  ]);
  const deps = make({ tools, scripts: [call, call, reply("Done.")] });
  await collect(runTurn(input(), deps));
  assert.equal(deps.model.requests.length, 3);
  assert.equal(deps.model.requests[0].tools.length, 1);
  assert.equal(deps.model.requests[2].tools.length, 0);
  assert.equal(tools.calls.length, 2);
});

test("a model failure yields a friendly error and leaves the message to retry", async () => {
  const deps = make({ scripts: [() => new Error("503")] });
  const events = await collect(runTurn(input(), deps));
  assert.equal(events.at(-1).data.code, "model");
  assert.deepEqual(
    deps.store.messages.map((m) => m.role),
    ["user"],
  );
  assert.equal(deps.store.conversations.get(C1).streaming, false);
});

test("a retry with the same message id does not store a second user message", async () => {
  const deps = make({ scripts: [() => new Error("503"), reply("Hello")] });
  const first = await collect(runTurn(input(), deps));
  assert.equal(first.at(-1).data.code, "model");
  const conversationId = C1;
  await collect(runTurn(input({ conversationId }), deps));
  assert.deepEqual(
    deps.store.messages.map((m) => m.role),
    ["user", "assistant"],
  );
});

test("resending an already answered message replays the reply for free", async () => {
  const deps = make();
  await collect(runTurn(input(), deps));
  const again = await collect(runTurn(input({ conversationId: C1 }), deps));
  assert.deepEqual(
    again.map((e) => e.event),
    ["meta", "delta", "done"],
  );
  assert.equal(again[1].data.text, "Hello there");
  assert.equal(deps.model.requests.length, 1);
});

test("a stopped stream keeps the partial reply and marks it stopped", async () => {
  const controller = new AbortController();
  const deps = make({
    scripts: [reply("one ", "two ", "three")],
  });
  deps.signal = controller.signal;
  const events = [];
  for await (const e of runTurn(input(), deps)) {
    events.push(e);
    if (e.event === "delta") controller.abort();
  }
  const last = deps.store.messages.at(-1);
  assert.equal(last.role, "assistant");
  assert.equal(last.stopped, true);
  assert.equal(last.parts[0].text, "one ");
  assert.equal(deps.store.conversations.get(C1).streaming, false);
});

test("a consumer that stops reading still saves the partial reply", async () => {
  const deps = make({ scripts: [reply("one ", "two ", "three")] });
  const gen = runTurn(input(), deps);
  await gen.next();
  await gen.next();
  await gen.return(undefined);
  const last = deps.store.messages.at(-1);
  assert.equal(last.stopped, true);
  assert.equal(last.parts[0].text, "one ");
  assert.equal(deps.store.conversations.get(C1).streaming, false);
});

test("retrieved chunks ride in the request copy only, and sources are reported", async () => {
  const deps = make();
  const events = await collect(
    runTurn(
      input({
        profile: {
          ...profile,
          retrieve: async () => [
            {
              slug: "admissions",
              title: "Admissions",
              body: "Applicants apply online.",
            },
          ],
        },
      }),
      deps,
    ),
  );
  assert.deepEqual(events[0].data.sources, [
    { slug: "admissions", title: "Admissions" },
  ]);
  const sent = deps.model.requests[0].messages.at(-1).parts[0].text;
  assert.match(
    sent,
    /<reference>[\s\S]*Applicants apply online\.[\s\S]*<\/reference>/,
  );
  assert.equal(deps.store.messages[0].parts[0].text, "hi");
  assert.doesNotMatch(deps.model.requests[0].system, /Applicants/);
});

test("history trimming respects the caps and starts on a user turn", () => {
  const msgs = [];
  for (let i = 0; i < 20; i++) {
    msgs.push({ role: "user", parts: [text(`q${i}`)] });
    msgs.push({ role: "assistant", parts: [text(`a${i}`)] });
  }
  const kept = trimHistory(msgs, { maxMessages: 12, maxTokens: 6000 });
  assert.equal(kept.length, 12);
  assert.equal(kept[0].role, "user");
  assert.equal(kept.at(-1).parts[0].text, "a19");

  const odd = trimHistory(msgs, { maxMessages: 11, maxTokens: 6000 });
  assert.equal(odd[0].role, "user");
  assert.equal(odd.length, 10);
});

test("trimming never orphans a tool result from its call", () => {
  const msgs = [
    { role: "user", parts: [text("who owes fees")] },
    {
      role: "assistant",
      parts: [{ type: "tool_call", id: "1", name: "t", args: {} }],
    },
    {
      role: "user",
      parts: [{ type: "tool_result", id: "1", name: "t", result: {} }],
    },
    { role: "assistant", parts: [text("these")] },
    { role: "user", parts: [text("thanks")] },
  ];
  const kept = trimHistory(msgs, { maxMessages: 3, maxTokens: 6000 });
  assert.deepEqual(
    kept.map((m) => m.parts[0].type),
    ["text"],
  );
  assert.equal(kept[0].parts[0].text, "thanks");
});

test("the token cap drops oldest messages but keeps the newest", () => {
  const big = "x".repeat(4000);
  const msgs = [
    { role: "user", parts: [text(big)] },
    { role: "assistant", parts: [text(big)] },
    { role: "user", parts: [text("latest")] },
  ];
  const kept = trimHistory(msgs, { maxMessages: 12, maxTokens: 1500 });
  assert.equal(kept.at(-1).parts[0].text, "latest");
  assert.ok(kept.length < 3);
});

test("SSE frames carry the event name and JSON data", () => {
  assert.equal(
    encodeSse({ event: "delta", data: { text: "hi" } }),
    'event: delta\ndata: {"text":"hi"}\n\n',
  );
});

test("guards: message length, body size and env switches", () => {
  assert.equal(validateMessageText("  hello  "), "hello");
  assert.equal(validateMessageText("x".repeat(1000)).length, 1000);
  assert.equal(validateMessageText("x".repeat(1001)), null);
  assert.equal(bodyTooLarge("x".repeat(4096)), false);
  assert.equal(bodyTooLarge("x".repeat(4097)), true);
  assert.equal(
    switchedOffByEnv("landing", { CHAT_LANDING_ENABLED: "false" }),
    true,
  );
  assert.equal(
    switchedOffByEnv("landing", { CHAT_SCHOOL_ENABLED: "false" }),
    false,
  );
  assert.equal(
    switchedOffByEnv("school", { CHAT_SCHOOL_ENABLED: " FALSE " }),
    true,
  );
  assert.equal(switchedOffByEnv("school", {}), false);
});

test("Gemini mapping: roles, tool calls with signatures, and tool results", () => {
  const contents = toGeminiContents([
    { role: "user", parts: [text("hi")] },
    {
      role: "assistant",
      parts: [
        {
          type: "tool_call",
          id: "c1",
          name: "list_modules",
          args: { a: 1 },
          providerMeta: { thoughtSignature: "sig" },
        },
      ],
    },
    {
      role: "user",
      parts: [
        { type: "tool_result", id: "c1", name: "list_modules", result: [1] },
      ],
    },
  ]);
  assert.equal(contents[0].role, "user");
  assert.equal(contents[1].role, "model");
  assert.equal(contents[1].parts[0].thoughtSignature, "sig");
  assert.equal(contents[1].parts[0].functionCall.name, "list_modules");
  assert.deepEqual(contents[2].parts[0].functionResponse.response, {
    output: [1],
  });
});

test("sseStream encodes each event as bytes and ends when the turn ends", async () => {
  const { sseStream } = await import("../../src/features/chat/core/sse.ts");
  const deps = make();
  const stream = sseStream(runTurn(input(), deps));
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let body = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    body += decoder.decode(value);
  }
  assert.match(body, /^event: meta\n/);
  assert.match(body, /event: delta\ndata: \{"text":"Hello"\}/);
  assert.match(body, /event: done\n/);
});

test("cancelling the SSE stream stops the turn and keeps the partial reply", async () => {
  const { sseStream } = await import("../../src/features/chat/core/sse.ts");
  const deps = make({ scripts: [reply("one ", "two ", "three")] });
  const reader = sseStream(runTurn(input(), deps)).getReader();
  await reader.read();
  await reader.read();
  await reader.cancel();
  const last = deps.store.messages.at(-1);
  assert.equal(last.stopped, true);
  assert.equal(deps.store.conversations.get(C1).streaming, false);
});

test("a retry after a stopped partial reply gets a fresh answer, not the cut-off text", async () => {
  const controller = new AbortController();
  const deps = make({
    scripts: [reply("half ", "an ", "answer"), reply("A complete answer.")],
  });
  deps.signal = controller.signal;
  for await (const e of runTurn(input(), deps)) {
    if (e.event === "delta") controller.abort();
  }
  assert.equal(deps.store.messages.at(-1).stopped, true);
  const fresh = new AbortController();
  deps.signal = fresh.signal;
  const events = await collect(runTurn(input({ conversationId: C1 }), deps));
  assert.equal(deps.model.requests.length, 2);
  // the model was asked again with the question last, not handed the partial
  const sent = deps.model.requests[1].messages;
  assert.equal(sent.at(-1).role, "user");
  assert.deepEqual(
    sent.map((m) => m.role),
    ["user"],
  );
  assert.equal(
    events
      .filter((e) => e.event === "delta")
      .map((e) => e.data.text)
      .join(""),
    "A complete answer.",
  );
});

test("an over-limit request is refused before a conversation, a message or a claim exists", async () => {
  const deps = make({
    limiter: new FakeLimiter({ allowed: false, reason: "limit" }),
  });
  for (let i = 0; i < 3; i++)
    await collect(runTurn(input({ clientMessageId: `m${i}` }), deps));
  assert.equal(deps.store.conversations.size, 0);
  assert.equal(deps.store.messages.length, 0);
});

test("the provider's own rate limit and the all-assistants minute cap both show as busy", async () => {
  const limited = new Error("429 quota exceeded");
  limited.status = 429;
  const deps = make({ scripts: [() => limited] });
  const events = await collect(runTurn(input(), deps));
  assert.equal(events.at(-1).data.code, "overloaded");
  assert.match(events.at(-1).data.message, /busy/);
  const rate = make({
    limiter: new FakeLimiter({ allowed: false, reason: "rate", resetAt: "x" }),
  });
  const refused = await collect(runTurn(input(), rate));
  assert.equal(refused[0].data.code, "overloaded");
  assert.equal(rate.model.requests.length, 0);
});

test("a failed model call is logged without the message or any long token", async () => {
  const seen = [];
  const original = console.error;
  console.error = (...args) => seen.push(args.join(" "));
  try {
    const err = new Error(
      "boom key=AQ.Ab8RN6IexampleExampleExampleExampleExample12345 user said: secret words",
    );
    err.status = 500;
    await collect(
      runTurn(
        input({ text: "my private question" }),
        make({ scripts: [() => err] }),
      ),
    );
  } finally {
    console.error = original;
  }
  assert.equal(seen.length, 1);
  assert.match(seen[0], /\[chat\] model call failed: 500/);
  assert.doesNotMatch(seen[0], /Ab8RN6I|my private question/);
});
