import test from "node:test";
import assert from "node:assert/strict";

// Epic 3: the school assistant's tool registry (gating, projection, failure
// mapping) and request handler, run against fake data and fake ports.
const { createSchoolTools, schoolSuggestions, fitResult, SCHOOL_LINKS } =
  await import("../../src/features/chat/tools/school-tools.ts");
const { handleSchoolPost, handleSchoolGet, handleSchoolDelete } =
  await import("../../src/features/chat/server/school-handler.ts");
const { SCHOOL_SYSTEM_PROMPT, createSchoolProfile } =
  await import("../../src/features/chat/profiles/school.ts");
const { FakeModel, FakeStore, FakeLimiter } =
  await import("../../src/features/chat/testing/fakes.ts");

const ALL_MODULES = ["examinations", "finance", "records"];

function data(overrides = {}) {
  return {
    markingQueue: async () => [
      {
        assessmentId: "a1",
        title: "Maths Test",
        waiting: 4,
        oldestSubmittedAt: null,
      },
      {
        assessmentId: "a2",
        title: "English Quiz",
        waiting: 2,
        oldestSubmittedAt: null,
      },
    ],
    owingStudents: async (status) => ({
      total: status === "unpaid" ? 3 : 1,
      rows:
        status === "unpaid"
          ? [
              { name: "Ada Obi", level: "JSS 1", owing: 50000, paid: 0 },
              { name: "Tunde Ola", level: "JSS 2", owing: 90000, paid: 0 },
              { name: "Bola Eze", level: "JSS 1", owing: 70000, paid: 0 },
            ]
          : [{ name: "Chi Uba", level: "JSS 1", owing: 20000, paid: 30000 }],
    }),
    ownResults: async () => [
      {
        title: "Maths",
        score: 14,
        max: 17,
        passing: 9,
        publishedAt: "2026-10-01",
      },
    ],
    openAssessments: async () => [
      { id: "q1", title: "English Quiz", durationMinutes: 20, closesAt: null },
    ],
    ownFees: async () => ({
      amountDue: 120000,
      amountPaid: 0,
      balanceDue: 120000,
    }),
    childrenResults: async () => [
      {
        studentName: "Chidi Adeyemi",
        title: "Maths",
        score: 14,
        max: 17,
        passing: 9,
        publishedAt: "x",
      },
      {
        studentName: "Kunle Adeyemi",
        title: "English",
        score: 11,
        max: 20,
        passing: 10,
        publishedAt: "x",
      },
    ],
    assessmentStatus: async () => [
      {
        title: "Maths Test",
        status: "completed",
        subject: "Maths",
        level: "JSS 1",
        opensAt: null,
        closesAt: null,
      },
      {
        title: "English Quiz",
        status: "active",
        subject: "English",
        level: "JSS 1",
        opensAt: null,
        closesAt: "2026-11-05",
      },
      {
        title: "Draft Exam",
        status: "draft",
        subject: "Science",
        level: null,
        opensAt: null,
        closesAt: null,
      },
    ],
    calendar: async () => ({
      sessions: [
        {
          name: "2026/2027",
          start: "2026-09-07",
          end: "2027-07-20",
          status: "active",
        },
      ],
      terms: [
        {
          name: "First term",
          session: "2026/2027",
          start: "2026-09-07",
          end: "2026-12-18",
          status: "active",
        },
      ],
    }),
    attendanceSummary: async (days) => ({
      from: "2026-10-04",
      to: "2026-11-03",
      present: 900,
      absent: 60,
      late: 40,
      total: 1000,
      rate: 0.9 + days * 0,
      byLevel: [
        { level: "JSS 1", rate: 0.92, total: 500 },
        { level: "JSS 2", rate: 0.88, total: 0 },
      ],
    }),
    findPeople: async (term) =>
      [
        { kind: "Student", name: "Ada Obi", detail: "JSS 1" },
        { kind: "Staff", name: "Ada Bello", detail: null },
      ].filter((p) => p.name.toLowerCase().includes(term.toLowerCase())),
    childrenFees: async () => [
      {
        studentName: "Chidi Adeyemi",
        amountDue: 120000,
        amountPaid: 0,
        balanceDue: 120000,
        status: "unpaid",
      },
      {
        studentName: "Kunle Adeyemi",
        amountDue: 120000,
        amountPaid: 120000,
        balanceDue: 0,
        status: "paid",
      },
    ],
    ...overrides,
  };
}

function ctx(role, permissions = [], modules = ALL_MODULES, overrides) {
  return {
    tenantSlug: "northfield",
    role,
    permissions,
    modules,
    data: data(overrides),
  };
}

const names = (c) =>
  createSchoolTools(c)
    .declarations()
    .map((t) => t.name);

test("the offered tools are the registry filtered by module, permission and role", () => {
  assert.deepEqual(
    names(
      ctx("school_administrator", [
        "finance.balances.read",
        "examinations.assessment.grade",
      ]),
    ),
    ["get_marking_queue", "get_unpaid_fees", "get_school_calendar"],
  );
  assert.deepEqual(names(ctx("teacher", ["examinations.assessment.grade"])), [
    "get_marking_queue",
    "get_school_calendar",
  ]);
  assert.deepEqual(names(ctx("student", [])), [
    "get_my_results",
    "get_open_assessments",
    "get_my_fees",
    "get_school_calendar",
  ]);
  assert.deepEqual(names(ctx("parent_guardian", [])), [
    "get_school_calendar",
    "get_children_results",
    "get_children_fees",
  ]);
});

test("a missing permission, a missing module or an unknown role offers nothing extra", () => {
  assert.deepEqual(names(ctx("teacher", [])), ["get_school_calendar"]);
  assert.deepEqual(
    names(ctx("accountant", ["finance.balances.read"], ["finance"])),
    ["get_unpaid_fees", "get_school_calendar"],
  );
  assert.deepEqual(
    names(
      ctx("school_administrator", ["finance.balances.read"], ["examinations"]),
    ),
    ["get_school_calendar"],
  );
  assert.deepEqual(names(ctx(null, [])), ["get_school_calendar"]);
  // a student never gets the staff tools, even holding the permission
  assert.ok(
    !names(
      ctx("student", [
        "finance.balances.read",
        "examinations.assessment.grade",
      ]),
    ).includes("get_unpaid_fees"),
  );
});

test("tool schemas never carry a tenant or user id", () => {
  const all = createSchoolTools(
    ctx("school_administrator", [
      "finance.balances.read",
      "examinations.assessment.grade",
    ]),
  ).declarations();
  const parent = createSchoolTools(ctx("parent_guardian", [])).declarations();
  for (const t of [...all, ...parent]) {
    assert.doesNotMatch(
      JSON.stringify(t.parameters),
      /tenant|user|profile|student_?id|guardian_?id/i,
    );
  }
});

test("a tool that is not offered answers exactly like one that does not exist", async () => {
  const tools = createSchoolTools(
    ctx("teacher", ["examinations.assessment.grade"]),
  );
  assert.deepEqual(await tools.run("get_unpaid_fees", {}), {
    ok: false,
    error: "not_found",
  });
  assert.deepEqual(await tools.run("drop_table", {}), {
    ok: false,
    error: "not_found",
  });
});

test("marking queue: counts, projection and a server-built link", async () => {
  const tools = createSchoolTools(
    ctx("teacher", ["examinations.assessment.grade"]),
  );
  const result = await tools.run("get_marking_queue", {});
  assert.equal(result.ok, true);
  assert.equal(result.data.count, 6);
  assert.deepEqual(result.data.items[0], {
    assessment: "Maths Test",
    scriptsWaiting: 4,
    oldestSubmitted: null,
  });
  assert.equal(result.link.href, "/northfield/examinations/assessments");
  const single = createSchoolTools(
    ctx("teacher", ["examinations.assessment.grade"], ALL_MODULES, {
      markingQueue: async () => [
        {
          assessmentId: "a9",
          title: "One",
          waiting: 1,
          oldestSubmittedAt: null,
        },
      ],
    }),
  );
  assert.equal(
    (await single.run("get_marking_queue", {})).link.href,
    "/northfield/examinations/assessments/a9/grading",
  );
});

test("unpaid fees: level filter, all_owing merge, ordering and validation", async () => {
  const tools = createSchoolTools(ctx("accountant", ["finance.balances.read"]));
  const all = await tools.run("get_unpaid_fees", { status: "all_owing" });
  assert.equal(all.data.count, 4);
  assert.equal(all.data.items[0].student, "Tunde Ola");
  const jss1 = await tools.run("get_unpaid_fees", {
    status: "all_owing",
    level: "jss 1",
  });
  assert.deepEqual(
    jss1.data.items.map((i) => i.student),
    ["Bola Eze", "Ada Obi", "Chi Uba"],
  );
  assert.equal(jss1.data.count, 3);
  assert.equal(
    all.link.href,
    "/northfield/finance/balances?balanceStatus=unpaid",
  );
  for (const bad of [
    { status: "everything" },
    { level: "x".repeat(61) },
    { level: 5 },
  ]) {
    assert.deepEqual(await tools.run("get_unpaid_fees", bad), {
      ok: false,
      error: "not_found",
    });
  }
});

test("student tools read only the student's own data and link to their pages", async () => {
  const tools = createSchoolTools(ctx("student", []));
  const results = await tools.run("get_my_results", {});
  assert.deepEqual(results.data.items, [
    {
      assessment: "Maths",
      score: 14,
      outOf: 17,
      passMark: 9,
      published: "2026-10-01",
    },
  ]);
  const open = await tools.run("get_open_assessments", {});
  assert.equal(open.link.href, "/exam/northfield/q1");
  const fees = await tools.run("get_my_fees", {});
  assert.deepEqual(fees.data.items[0], {
    due: 120000,
    paid: 0,
    stillOwing: 120000,
  });
  const none = createSchoolTools(
    ctx("student", [], ALL_MODULES, { ownFees: async () => null }),
  );
  assert.deepEqual((await none.run("get_my_fees", {})).data, {
    count: 0,
    items: [],
  });
});

test("parent tools narrow by child name but can only ever see linked children", async () => {
  const tools = createSchoolTools(ctx("parent_guardian", []));
  const both = await tools.run("get_children_results", {});
  assert.equal(both.data.count, 2);
  const one = await tools.run("get_children_results", { child: "kunle" });
  assert.deepEqual(
    one.data.items.map((i) => i.child),
    ["Kunle Adeyemi"],
  );
  const stranger = await tools.run("get_children_fees", {
    child: "Somebody Else",
  });
  assert.equal(stranger.data.count, 0);
  assert.deepEqual(stranger.data.items, []);
});

test("data failures reach the model only as typed errors and are audited", async () => {
  const events = [];
  const denied = createSchoolTools(
    ctx("teacher", ["examinations.assessment.grade"], ALL_MODULES, {
      markingQueue: async () => {
        throw new Error(
          "permission denied for function list_desk_marking_queue",
        );
      },
    }),
    (e) => events.push(e),
  );
  assert.deepEqual(await denied.run("get_marking_queue", {}), {
    ok: false,
    error: "not_permitted",
  });
  const broken = createSchoolTools(
    ctx("teacher", ["examinations.assessment.grade"], ALL_MODULES, {
      markingQueue: async () => {
        throw new Error(
          'relation "x" does not exist: select * from secret_table',
        );
      },
    }),
    (e) => events.push(e),
  );
  const result = await broken.run("get_marking_queue", {});
  assert.deepEqual(result, { ok: false, error: "unavailable" });
  assert.doesNotMatch(JSON.stringify(result), /secret_table/);
  assert.deepEqual(events, [
    { tool: "get_marking_queue", outcome: "denied" },
    { tool: "get_marking_queue", outcome: "failure" },
  ]);
});

test("a failing audit hook never changes the answer", async () => {
  const tools = createSchoolTools(ctx("student", []), () => {
    throw new Error("audit down");
  });
  assert.equal((await tools.run("get_my_results", {})).ok, true);
});

test("results are capped at 20 rows and shrunk to the size budget", async () => {
  const many = Array.from({ length: 50 }, (_, i) => ({
    title: `Exam ${i}`,
    score: i,
    max: 100,
    passing: 40,
    publishedAt: "2026-01-01",
  }));
  const tools = createSchoolTools(
    ctx("student", [], ALL_MODULES, { ownResults: async () => many }),
  );
  const result = await tools.run("get_my_results", {});
  assert.equal(result.data.items.length, 20);
  assert.equal(result.data.count, 50);
  const huge = fitResult({
    count: 20,
    items: Array.from({ length: 20 }, () => ({ text: "x".repeat(1000) })),
  });
  assert.ok(JSON.stringify(huge).length <= 8000);
  assert.ok(huge.items.length < 20 && huge.items.length > 0);
});

test("suggestions come only from tools the user is offered", () => {
  assert.deepEqual(schoolSuggestions(ctx("student", [])), [
    "How did I do in my results?",
    "Do I have an exam open?",
    "Do I owe fees?",
  ]);
  assert.deepEqual(schoolSuggestions(ctx("teacher", [])), [
    "When does the term end?",
  ]);
});

test("link templates are fixed route shapes", () => {
  assert.equal(SCHOOL_LINKS.myFees("n"), "/n/my-fees");
  assert.equal(SCHOOL_LINKS.sit("n", "q"), "/exam/n/q");
});

test("the school prompt states the rules and puts per-user text last", () => {
  assert.match(SCHOOL_SYSTEM_PROMPT, /call a tool/);
  assert.match(SCHOOL_SYSTEM_PROMPT, /Your role doesn't include that/);
  assert.match(SCHOOL_SYSTEM_PROMPT, /only read/);
  const profile = createSchoolProfile({
    schoolName: "Northfield",
    role: "teacher",
  });
  assert.ok(profile.systemPrompt.startsWith(SCHOOL_SYSTEM_PROMPT));
  assert.match(profile.systemPrompt, /role is teacher at Northfield/);
  assert.equal(profile.id, "school");
});

// ---- handler -------------------------------------------------------------

const IDENTITY = {
  tenantId: "t1",
  tenantSlug: "northfield",
  schoolName: "Northfield",
  profileId: "p1",
  role: "teacher",
  permissions: ["examinations.assessment.grade"],
  modules: ALL_MODULES,
};

const reply =
  (...chunks) =>
  () => [
    ...chunks.map((c) => ({ type: "text", text: c })),
    { type: "done", inputTokens: 10, outputTokens: 5 },
  ];

function deps(overrides = {}) {
  const store = new FakeStore();
  const audited = [];
  const sessionCalls = [];
  return {
    store,
    audited,
    sessionCalls,
    identify: async () =>
      overrides.identity === undefined ? IDENTITY : overrides.identity,
    model: () => new FakeModel(overrides.scripts ?? [reply("Hi")]),
    store_: store,
    limiter: overrides.limiter ?? new FakeLimiter(),
    session: () => ({
      recent: async () => [{ id: "c1", title: "Earlier", lastMessageAt: "x" }],
      load: async (id) => ({
        conversationId: id,
        messages: [{ role: "user", text: "hi" }],
      }),
      remove: async (id) => sessionCalls.push(id),
    }),
    toolData: () => data(),
    audit: async (identity, event) => audited.push([identity.profileId, event]),
    env: overrides.env ?? {},
  };
}

function wire(d) {
  return { ...d, store: () => d.store_ };
}

function post(body) {
  return new Request("http://x/api/chat/school/northfield", {
    method: "POST",
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

async function frames(response) {
  return (await response.text())
    .split("\n\n")
    .filter(Boolean)
    .map((f) => {
      const [e, d] = f.split("\n");
      return { event: e.slice(7), data: JSON.parse(d.slice(6)) };
    });
}

test("a non-member is turned away before the model, the limiter or the store", async () => {
  const d = wire(deps({ identity: null }));
  const events = await frames(
    await handleSchoolPost(
      post({ message: "hi", clientMessageId: "m" }),
      "northfield",
      d,
    ),
  );
  assert.equal(events[0].data.code, "unauthorised");
  assert.equal(d.limiter.consumed, 0);
  assert.equal(d.store_.conversations.size, 0);
  const got = await handleSchoolGet(new Request("http://x"), "northfield", d);
  assert.equal(got.status, 401);
  const del = await handleSchoolDelete(
    new Request("http://x?conversationId=c1"),
    "northfield",
    d,
  );
  assert.equal(del.status, 401);
  assert.deepEqual(d.sessionCalls, []);
});

test("a school turn calls a tool as the user, audits it and streams the answer", async () => {
  const d = wire(
    deps({
      scripts: [
        () => [
          { type: "tool_call", id: "c1", name: "get_marking_queue", args: {} },
          { type: "done", inputTokens: 20, outputTokens: 2 },
        ],
        reply("Six scripts are waiting."),
      ],
    }),
  );
  const res = await handleSchoolPost(
    post({ message: "anything to mark?", clientMessageId: "m1" }),
    "northfield",
    d,
  );
  const events = await frames(res);
  assert.deepEqual(
    events.map((e) => e.event),
    ["meta", "tool", "tool", "delta", "done"],
  );
  assert.equal(events[2].data.status, "done");
  assert.match(
    events[2].data.link.href,
    /^\/northfield\/examinations\/assessments/,
  );
  assert.deepEqual(d.audited, [
    ["p1", { tool: "get_marking_queue", outcome: "success" }],
  ]);
  const conv = [...d.store_.conversations.values()][0];
  assert.deepEqual(conv.owner, {
    surface: "school",
    tenantId: "t1",
    userProfileId: "p1",
  });
});

test("the model is only offered this user's tools and the user's role is in the prompt", async () => {
  const model = new FakeModel([reply("ok")]);
  const d = wire(deps());
  d.model = () => model;
  await (
    await handleSchoolPost(
      post({ message: "hi", clientMessageId: "m1" }),
      "northfield",
      d,
    )
  ).text();
  assert.deepEqual(
    model.requests[0].tools.map((t) => t.name),
    ["get_marking_queue", "get_school_calendar"],
  );
  assert.match(model.requests[0].system, /role is teacher at Northfield/);
});

test("asking the model for a tool the user lacks is denied without data or audit rows for success", async () => {
  const d = wire(
    deps({
      scripts: [
        () => [
          { type: "tool_call", id: "c1", name: "get_unpaid_fees", args: {} },
          { type: "done", inputTokens: 1, outputTokens: 1 },
        ],
        reply("Your role doesn't include that, so I can't look it up."),
      ],
    }),
  );
  const events = await frames(
    await handleSchoolPost(
      post({ message: "who owes fees", clientMessageId: "m1" }),
      "northfield",
      d,
    ),
  );
  assert.equal(events[2].data.status, "denied");
  assert.deepEqual(d.audited, []);
});

test("limits, the env switch, bad bodies and a missing key end the turn without the model", async () => {
  const cases = [
    [
      { limiter: new FakeLimiter({ allowed: false, reason: "limit" }) },
      "limit",
    ],
    [{ env: { CHAT_SCHOOL_ENABLED: "false" } }, "off"],
  ];
  for (const [over, code] of cases) {
    const events = await frames(
      await handleSchoolPost(
        post({ message: "hi", clientMessageId: "m" }),
        "northfield",
        wire(deps(over)),
      ),
    );
    assert.equal(events[0].data.code, code);
  }
  const bad = await frames(
    await handleSchoolPost(post("nope"), "northfield", wire(deps())),
  );
  assert.equal(bad[0].data.code, "invalid");
  const d = wire(deps());
  d.model = () => {
    throw new Error("no key");
  };
  const off = await frames(
    await handleSchoolPost(
      post({ message: "hi", clientMessageId: "m" }),
      "northfield",
      d,
    ),
  );
  assert.equal(off[0].data.code, "off");
});

test("GET returns the latest chat, the recent list and tool-driven suggestions", async () => {
  const d = wire(deps());
  const body = await (
    await handleSchoolGet(new Request("http://x"), "northfield", d)
  ).json();
  assert.equal(body.conversationId, "c1");
  assert.deepEqual(body.messages, [{ role: "user", text: "hi" }]);
  assert.equal(body.recent[0].title, "Earlier");
  assert.deepEqual(body.suggestions, [
    "Anything waiting to mark?",
    "When does the term end?",
  ]);
  const other = await (
    await handleSchoolGet(
      new Request("http://x?conversationId=c9"),
      "northfield",
      d,
    )
  ).json();
  assert.equal(other.conversationId, "c9");
});

test("DELETE removes only the named conversation through the user's own session", async () => {
  const d = wire(deps());
  await handleSchoolDelete(
    new Request("http://x?conversationId=c1"),
    "northfield",
    d,
  );
  await handleSchoolDelete(new Request("http://x"), "northfield", d);
  assert.deepEqual(d.sessionCalls, ["c1"]);
});

const STAFF = [
  "examinations.assessment.read",
  "attendance.record.read",
  "records.student.read",
];
const STAFF_MODULES = ["examinations", "attendance", "records"];

test("the extra staff tools are gated by module, permission and role", () => {
  assert.deepEqual(names(ctx("school_administrator", STAFF, STAFF_MODULES)), [
    "get_assessment_status",
    "get_school_calendar",
    "get_attendance_summary",
    "find_person",
  ]);
  // find_person needs any one records read permission
  assert.ok(
    names(ctx("teacher", ["records.staff.read"], ["records"])).includes(
      "find_person",
    ),
  );
  assert.ok(!names(ctx("teacher", [], ["records"])).includes("find_person"));
  // attendance needs the module and the permission
  assert.ok(
    !names(
      ctx("teacher", ["attendance.record.read"], ["examinations"]),
    ).includes("get_attendance_summary"),
  );
  // students and parents never get staff tools, even holding the permissions
  for (const role of ["student", "parent_guardian"]) {
    const offered = names(ctx(role, STAFF, STAFF_MODULES));
    for (const tool of [
      "get_assessment_status",
      "get_attendance_summary",
      "find_person",
    ]) {
      assert.ok(!offered.includes(tool), `${role} must not get ${tool}`);
    }
  }
});

test("assessment status orders by relevance and summarises counts", async () => {
  const tools = createSchoolTools(
    ctx("school_administrator", STAFF, STAFF_MODULES),
  );
  const result = await tools.run("get_assessment_status", {});
  assert.deepEqual(
    result.data.items.map((i) => i.status),
    ["active", "draft", "completed"],
  );
  assert.match(result.data.note, /completed 1/);
  assert.equal(result.link.href, "/northfield/examinations/assessments");
});

test("calendar shows sessions and terms to any member", async () => {
  const tools = createSchoolTools(ctx("student", []));
  const result = await tools.run("get_school_calendar", {});
  assert.equal(result.ok, true);
  assert.deepEqual(
    result.data.items.map((i) => [i.kind, i.name]),
    [
      ["session", "2026/2027"],
      ["term", "First term"],
    ],
  );
});

test("attendance summary validates days, drops empty classes and links to attendance", async () => {
  const tools = createSchoolTools(
    ctx("school_administrator", STAFF, STAFF_MODULES),
  );
  const result = await tools.run("get_attendance_summary", { days: 7 });
  assert.equal(result.data.items[0].present, 900);
  assert.deepEqual(result.data.items.slice(1), [
    { class: "JSS 1", rate: 0.92, recorded: 500 },
  ]);
  assert.equal((await tools.run("get_attendance_summary", {})).ok, true);
  for (const bad of [
    { days: 0 },
    { days: 91 },
    { days: 2.5 },
    { days: "30" },
  ]) {
    assert.deepEqual(await tools.run("get_attendance_summary", bad), {
      ok: false,
      error: "not_found",
    });
  }
});

test("find_person needs a real name and returns only what the viewer's session found", async () => {
  const tools = createSchoolTools(
    ctx("school_administrator", STAFF, STAFF_MODULES),
  );
  const result = await tools.run("find_person", { name: "ada" });
  assert.deepEqual(
    result.data.items.map((i) => i.name),
    ["Ada Obi", "Ada Bello"],
  );
  for (const bad of [
    {},
    { name: "a" },
    { name: "x".repeat(61) },
    { name: 5 },
  ]) {
    assert.deepEqual(await tools.run("find_person", bad), {
      ok: false,
      error: "not_found",
    });
  }
  assert.equal(
    (await tools.run("find_person", { name: "nobody" })).data.count,
    0,
  );
});

test("a school that switched the assistant off gets an off state and no model call", async () => {
  const d = wire(deps({ identity: { ...IDENTITY, assistantEnabled: false } }));
  const events = await frames(
    await handleSchoolPost(
      post({ message: "hi", clientMessageId: "m" }),
      "northfield",
      d,
    ),
  );
  assert.equal(events[0].data.code, "off");
  assert.equal(d.limiter.consumed, 0);
  assert.equal(d.store_.conversations.size, 0);
});

test("GET ?recent=1 returns only the menu, without loading a conversation", async () => {
  const d = wire(deps());
  let loaded = 0;
  const base = d.session;
  d.session = (identity) => ({
    ...base(identity),
    load: async (id) => {
      loaded += 1;
      return base(identity).load(id);
    },
  });
  const body = await (
    await handleSchoolGet(new Request("http://x?recent=1"), "northfield", d)
  ).json();
  assert.deepEqual(Object.keys(body), ["recent"]);
  assert.equal(loaded, 0);
});
