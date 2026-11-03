import test from "node:test";
import assert from "node:assert/strict";

// Epic 2: the landing assistant's tools, session cookie and request handler,
// run against the in-memory fakes.
const { handleLandingPost, handleLandingGet, handleLandingDelete } =
  await import("../../src/features/chat/server/landing-handler.ts");
const { readLandingSession, newLandingSession } =
  await import("../../src/features/chat/server/landing-session-cookie.ts");
const { createLandingTools } =
  await import("../../src/features/chat/tools/landing-tools.ts");
const { LANDING_SYSTEM_PROMPT } =
  await import("../../src/features/chat/profiles/landing.ts");
const { FakeModel, FakeStore, FakeLimiter } =
  await import("../../src/features/chat/testing/fakes.ts");
const { hashKey } = await import("../../src/features/chat/core/hash.ts");

const SECRET = "test-secret";
const reply =
  (...chunks) =>
  () => [
    ...chunks.map((c) => ({ type: "text", text: c })),
    { type: "done", inputTokens: 10, outputTokens: 5 },
  ];

function deps(overrides = {}) {
  const store = new FakeStore();
  const cleared = [];
  return {
    store,
    cleared,
    model: () => new FakeModel(overrides.scripts ?? [reply("Hi", " there")]),
    limiter: overrides.limiter ?? new FakeLimiter(),
    session: {
      latest: async (hash) => {
        const entry = [...store.conversations].find(
          ([, c]) => c.owner.anonSessionHash === hash,
        );
        if (!entry) return null;
        return {
          conversationId: entry[0],
          messages: store.messages
            .filter((m) => m.conversationId === entry[0])
            .map((m) => ({ role: m.role, text: m.parts[0]?.text ?? "" })),
        };
      },
      clear: async (hash) => cleared.push(hash),
    },
    retrieve:
      overrides.retrieve ??
      (async () => [
        {
          slug: "admissions",
          title: "Admissions",
          body: "Public application pages.",
        },
      ]),
    secret: SECRET,
    env: overrides.env ?? {},
    secureCookie: false,
  };
}

function post(body, headers = {}) {
  return new Request("http://localhost/api/chat/landing", {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

async function frames(response) {
  const text = await response.text();
  return text
    .split("\n\n")
    .filter(Boolean)
    .map((f) => {
      const [e, d] = f.split("\n");
      return { event: e.slice(7), data: JSON.parse(d.slice(6)) };
    });
}

const cookieOf = (response) =>
  response.headers.get("set-cookie")?.split(";")[0] ?? null;

test("the first message streams a reply and sets a signed HttpOnly session cookie", async () => {
  const d = deps();
  const res = await handleLandingPost(
    post({ message: "What is CampusDesk?", clientMessageId: "m1" }),
    d,
  );
  assert.match(res.headers.get("content-type"), /text\/event-stream/);
  const setCookie = res.headers.get("set-cookie");
  assert.match(setCookie, /HttpOnly/);
  assert.match(setCookie, /SameSite=Lax/);
  assert.match(setCookie, /Max-Age=2592000/);
  const events = await frames(res);
  assert.deepEqual(
    events.map((e) => e.event),
    ["meta", "delta", "delta", "done"],
  );
  assert.deepEqual(events[0].data.sources, [
    { slug: "admissions", title: "Admissions" },
  ]);
});

test("only the hash of the session id is stored", async () => {
  const d = deps();
  const res = await handleLandingPost(
    post({ message: "hi", clientMessageId: "m1" }),
    d,
  );
  await res.text();
  const id = readLandingSession(cookieOf(res), SECRET);
  const stored = [...d.store.conversations.values()][0].owner.anonSessionHash;
  assert.equal(stored, hashKey("session", id));
  assert.notEqual(stored, id);
});

test("a returning visitor keeps their cookie and conversation", async () => {
  const d = deps({ scripts: [reply("One"), reply("Two")] });
  const first = await handleLandingPost(
    post({ message: "hi", clientMessageId: "m1" }),
    d,
  );
  const firstEvents = await frames(first);
  const cookie = cookieOf(first);
  const second = await handleLandingPost(
    post(
      {
        message: "and fees?",
        clientMessageId: "m2",
        conversationId: firstEvents[0].data.conversationId,
      },
      { cookie },
    ),
    { ...d, model: () => new FakeModel([reply("Two")]) },
  );
  assert.equal(second.headers.get("set-cookie"), null);
  const events = await frames(second);
  assert.equal(
    events[0].data.conversationId,
    firstEvents[0].data.conversationId,
  );
});

test("a forged or tampered cookie is ignored and replaced", async () => {
  const d = deps();
  const real = newLandingSession(SECRET);
  const tampered = `cd_chat=${real.id}.${"0".repeat(64)}`;
  assert.equal(readLandingSession(tampered, SECRET), null);
  assert.equal(
    readLandingSession(`cd_chat=${real.value}`, "other-secret"),
    null,
  );
  assert.equal(readLandingSession(`cd_chat=${real.value}`, SECRET), real.id);
  const res = await handleLandingPost(
    post({ message: "hi", clientMessageId: "m1" }, { cookie: tampered }),
    d,
  );
  await res.text();
  assert.ok(res.headers.get("set-cookie"));
  assert.notEqual(readLandingSession(cookieOf(res), SECRET), real.id);
});

test("another visitor cannot continue someone else's conversation", async () => {
  const d = deps({ scripts: [reply("One")] });
  const first = await handleLandingPost(
    post({ message: "hi", clientMessageId: "m1" }),
    d,
  );
  const conversationId = (await frames(first))[0].data.conversationId;
  const intruder = await handleLandingPost(
    post({ message: "hello", clientMessageId: "x1", conversationId }),
    { ...d, model: () => new FakeModel([reply("nope")]) },
  );
  const events = await frames(intruder);
  assert.equal(events[0].event, "error");
  assert.equal(events[0].data.code, "unauthorised");
});

test("bad bodies are refused as SSE errors before any model or database work", async () => {
  const d = deps();
  const cases = [
    "not json",
    JSON.stringify({ message: "x".repeat(5000), clientMessageId: "m" }),
    JSON.stringify({ message: "", clientMessageId: "m" }),
    JSON.stringify({ message: "hi" }),
  ];
  for (const body of cases) {
    const events = await frames(await handleLandingPost(post(body), d));
    assert.equal(events[0].data.code, "invalid");
  }
  assert.equal(d.limiter.consumed, 0);
  assert.equal(d.store.conversations.size, 0);
});

test("a missing model key makes the assistant unavailable, not a server error", async () => {
  const d = deps();
  d.model = () => {
    throw new Error("GEMINI_API_KEY is not set.");
  };
  const res = await handleLandingPost(
    post({ message: "hi", clientMessageId: "m1" }),
    d,
  );
  assert.equal(res.status, 200);
  const events = await frames(res);
  assert.equal(events[0].data.code, "off");
});

test("the env switch, limits and the global cap show friendly states", async () => {
  const off = await frames(
    await handleLandingPost(
      post({ message: "hi", clientMessageId: "m1" }),
      deps({ env: { CHAT_LANDING_ENABLED: "false" } }),
    ),
  );
  assert.equal(off[0].data.code, "off");
  for (const reason of ["limit", "cap"]) {
    const events = await frames(
      await handleLandingPost(
        post({ message: "hi", clientMessageId: "m1" }),
        deps({ limiter: new FakeLimiter({ allowed: false, reason }) }),
      ),
    );
    assert.equal(events[0].data.code, reason);
  }
});

test("GET returns the visitor's own chat and DELETE clears only theirs", async () => {
  const d = deps();
  const first = await handleLandingPost(
    post({ message: "hi", clientMessageId: "m1" }),
    d,
  );
  await first.text();
  const cookie = cookieOf(first);
  const got = await (
    await handleLandingGet(new Request("http://x", { headers: { cookie } }), d)
  ).json();
  assert.deepEqual(
    got.messages.map((m) => [m.role, m.text]),
    [
      ["user", "hi"],
      ["assistant", "Hi there"],
    ],
  );
  const stranger = await (
    await handleLandingGet(new Request("http://x"), d)
  ).json();
  assert.deepEqual(stranger, { conversationId: null, messages: [] });

  await handleLandingDelete(
    new Request("http://x", { headers: { cookie } }),
    d,
  );
  const id = readLandingSession(cookie, SECRET);
  assert.deepEqual(d.cleared, [hashKey("session", id)]);
  await handleLandingDelete(new Request("http://x"), d);
  assert.equal(d.cleared.length, 1);
});

test("landing tools: three static lookups with no database access", async () => {
  const tools = createLandingTools();
  assert.deepEqual(
    tools.declarations().map((t) => t.name),
    ["list_modules", "describe_module", "request_access_path"],
  );
  for (const t of tools.declarations()) {
    assert.ok(!JSON.stringify(t.parameters).match(/tenant|user/i));
  }
  const list = await tools.run("list_modules", {});
  assert.equal(list.ok, true);
  assert.ok(list.data.some((m) => m.slug === "examinations"));
  const one = await tools.run("describe_module", { slug: "finance" });
  assert.equal(one.ok, true);
  assert.match(one.data.summary, /Paystack/);
  assert.deepEqual(await tools.run("describe_module", { slug: "../etc" }), {
    ok: false,
    error: "not_found",
  });
  const start = await tools.run("request_access_path", {});
  assert.equal(start.link.href, "/request-access");
  assert.deepEqual(await tools.run("get_unpaid_fees", {}), {
    ok: false,
    error: "not_found",
  });
});

test("the landing prompt keeps retrieved text out of the system turn and states its rules", () => {
  assert.match(LANDING_SYSTEM_PROMPT, /<reference>/);
  assert.match(LANDING_SYSTEM_PROMPT, /data/);
  assert.match(LANDING_SYSTEM_PROMPT, /no pricing/);
  assert.match(LANDING_SYSTEM_PROMPT, /\/request-access/);
});

const { parseSseChunk } =
  await import("../../src/features/chat/core/sse-parse.ts");
const { encodeSse } = await import("../../src/features/chat/core/sse.ts");
const { parseSafeMarkdown } =
  await import("../../src/features/chat/core/safe-markdown.ts");

test("the client parser reads frames split across chunks and keeps the remainder", () => {
  const a = encodeSse({ event: "delta", data: { text: "Hel" } });
  const b = encodeSse({ event: "delta", data: { text: "lo" } });
  const whole = a + b;
  const cut = whole.length - 6;
  const first = parseSseChunk(whole.slice(0, cut));
  assert.equal(first.events.length, 1);
  const second = parseSseChunk(first.rest + whole.slice(cut));
  assert.deepEqual(second.events, [{ event: "delta", data: { text: "lo" } }]);
  assert.equal(second.rest, "");
  assert.deepEqual(parseSseChunk("event: x\ndata: {bad\n\n").events, []);
});

test("assistant Markdown renders only safe constructs", () => {
  const blocks = parseSafeMarkdown(
    "Hi **there**. See /request-access or [Ledger](/acme/ledger).\n\n- one\n- [bad](https://evil.com)\n- [js](javascript:alert(1))\n- <img src=x onerror=alert(1)> ![p](/a.png)",
  );
  const flat = JSON.stringify(blocks);
  assert.ok(!flat.includes("evil.com"));
  assert.ok(!flat.includes("javascript:"));
  const links = blocks
    .flatMap((b) => (b.type === "p" ? b.inlines : b.items.flat()))
    .filter((i) => i.t === "link")
    .map((i) => i.href);
  assert.deepEqual(links, ["/request-access", "/acme/ledger"]);
  const list = blocks.find((b) => b.type === "ul");
  assert.equal(list.items.length, 4);
  assert.ok(flat.includes("<img src=x onerror=alert(1)>"));
});

test("the anonymous allowance is keyed on the address, so dropping the cookie does not reset it", async () => {
  const keys = [];
  const limiter = {
    consume: async ({ actorKey }) => {
      keys.push(actorKey);
      return { allowed: true, remainingToday: 5 };
    },
    recordUsage: async () => {},
  };
  const d = deps({ limiter, scripts: [reply("a"), reply("b")] });
  d.model = () => new FakeModel([reply("a")]);
  for (const ip of ["203.0.113.7", "203.0.113.7", "198.51.100.2"]) {
    const res = await handleLandingPost(
      post({ message: "hi", clientMessageId: "m" }, { "x-forwarded-for": ip }),
      { ...d, model: () => new FakeModel([reply("a")]) },
    );
    await res.text();
  }
  assert.equal(
    keys[0],
    keys[1],
    "a new cookie from the same address shares one allowance",
  );
  assert.notEqual(keys[0], keys[2]);
});
