import type {
  ToolDeclaration,
  ToolOutcome,
  ToolRunner,
} from "../ports/types.ts";

// The school assistant's tool registry (AD-8, AD-9). Each tool declares the
// module, permission and role it needs; the offered list is the registry
// filtered by the signed-in user's own context, and a tool that is not offered
// is not defined to the model at all. Every tool is read-only and takes its
// data from `SchoolToolData`, whose production implementation runs on the
// user's own session so row-level security still decides what comes back.

export interface SchoolToolData {
  markingQueue(): Promise<
    {
      assessmentId: string;
      title: string;
      waiting: number;
      oldestSubmittedAt: string | null;
    }[]
  >;
  owingStudents(status: "unpaid" | "partial"): Promise<{
    total: number;
    rows: {
      name: string;
      level: string | null;
      owing: number;
      paid: number;
    }[];
  }>;
  ownResults(): Promise<
    {
      title: string;
      score: number | null;
      max: number;
      passing: number | null;
      publishedAt: string;
    }[]
  >;
  openAssessments(): Promise<
    {
      id: string;
      title: string;
      durationMinutes: number;
      closesAt: string | null;
    }[]
  >;
  ownFees(): Promise<{
    amountDue: number;
    amountPaid: number;
    balanceDue: number;
  } | null>;
  childrenResults(): Promise<
    {
      studentName: string;
      title: string;
      score: number | null;
      max: number;
      passing: number | null;
      publishedAt: string;
    }[]
  >;
  assessmentStatus(): Promise<
    {
      title: string;
      status: string;
      subject: string;
      level: string | null;
      opensAt: string | null;
      closesAt: string | null;
    }[]
  >;
  calendar(): Promise<{
    sessions: {
      name: string;
      start: string | null;
      end: string | null;
      status: string;
    }[];
    terms: {
      name: string;
      session: string | null;
      start: string | null;
      end: string | null;
      status: string;
    }[];
  }>;
  attendanceSummary(days: number): Promise<{
    from: string;
    to: string;
    present: number;
    absent: number;
    late: number;
    total: number;
    rate: number | null;
    byLevel: { level: string | null; rate: number | null; total: number }[];
  }>;
  findPeople(
    term: string,
  ): Promise<{ kind: string; name: string; detail: string | null }[]>;
  childrenFees(): Promise<
    {
      studentName: string;
      amountDue: number;
      amountPaid: number;
      balanceDue: number;
      status: string;
    }[]
  >;
}

export interface SchoolToolContext {
  tenantSlug: string;
  role: string | null;
  permissions: string[];
  modules: string[];
  data: SchoolToolData;
}

export type ToolAuditEvent = {
  tool: string;
  outcome: "success" | "denied" | "failure";
};

interface Gate {
  module?: string;
  permission?: string;
  // Any one of these (for a tool the search of which is itself scoped by RLS).
  anyPermission?: string[];
  roles?: string[];
  // Staff tools are permission-driven (custom roles have custom slugs), but a
  // student or guardian account never gets them, whatever it holds.
  notRoles?: string[];
}

interface SchoolTool {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
  // A first question that this tool can answer, offered as a suggestion.
  suggestion: string;
  requires: Gate;
  parse(args: Record<string, unknown>): Record<string, unknown> | null;
  run(
    ctx: SchoolToolContext,
    input: Record<string, unknown>,
  ): Promise<{ data: ToolData; link?: { href: string; label: string } }>;
}

// Uniform result shape so the runner can shrink `items` to fit the budget.
type ToolData = { count: number; items: unknown[]; note?: string };

const SELF_SERVICE_ROLES = ["student", "parent_guardian"];
const MAX_ITEMS = 20;
const MAX_RESULT_CHARS = 8000; // about 2,000 tokens

const money = (value: number) => Number(value);
const noArgs = () => ({});

function optionalText(args: Record<string, unknown>, key: string) {
  const value = args[key];
  if (value === undefined || value === null || value === "") return "";
  if (typeof value !== "string" || value.length > 60) return null;
  return value.trim();
}

function contains(haystack: string | null | undefined, needle: string) {
  if (!needle) return true;
  return (haystack ?? "").toLowerCase().includes(needle.toLowerCase());
}

// Links come from this fixed table of route templates, never from the model.
export const SCHOOL_LINKS = {
  marking: (slug: string, assessmentId?: string) =>
    assessmentId
      ? `/${slug}/examinations/assessments/${encodeURIComponent(assessmentId)}/grading`
      : `/${slug}/examinations/assessments`,
  balances: (slug: string, status: string) =>
    `/${slug}/finance/balances?balanceStatus=${status}`,
  results: (slug: string) => `/${slug}/examinations/results`,
  sit: (slug: string, assessmentId?: string) =>
    assessmentId
      ? `/exam/${slug}/${encodeURIComponent(assessmentId)}`
      : `/${slug}`,
  myFees: (slug: string) => `/${slug}/my-fees`,
  today: (slug: string) => `/${slug}`,
  assessments: (slug: string) => `/${slug}/examinations/assessments`,
  calendar: (slug: string) => `/${slug}/academic-structure`,
  attendance: (slug: string) => `/${slug}/attendance`,
  records: (slug: string) => `/${slug}/records`,
};

const TOOLS: SchoolTool[] = [
  {
    name: "get_marking_queue",
    description:
      "Exam scripts that have been submitted and are waiting for a mark, grouped by assessment. Only what the signed-in person is allowed to mark.",
    parameters: { type: "object", properties: {} },
    suggestion: "Anything waiting to mark?",
    requires: {
      module: "examinations",
      permission: "examinations.assessment.grade",
      notRoles: SELF_SERVICE_ROLES,
    },
    parse: noArgs,
    async run(ctx) {
      const rows = await ctx.data.markingQueue();
      return {
        data: {
          count: rows.reduce((sum, row) => sum + row.waiting, 0),
          items: rows.slice(0, MAX_ITEMS).map((row) => ({
            assessment: row.title,
            scriptsWaiting: row.waiting,
            oldestSubmitted: row.oldestSubmittedAt,
          })),
        },
        link: {
          href: SCHOOL_LINKS.marking(
            ctx.tenantSlug,
            rows.length === 1 ? rows[0].assessmentId : undefined,
          ),
          label: "Open marking",
        },
      };
    },
  },
  {
    name: "get_unpaid_fees",
    description:
      "Students who owe school fees this term. Optionally narrow by class or level name such as 'JSS 1'. status is 'unpaid' (paid nothing), 'partial' or 'all_owing'.",
    parameters: {
      type: "object",
      properties: {
        status: { type: "string", enum: ["unpaid", "partial", "all_owing"] },
        level: {
          type: "string",
          description: "Class or level name, e.g. JSS 1.",
        },
      },
    },
    suggestion: "Who owes fees?",
    requires: {
      module: "finance",
      permission: "finance.balances.read",
      notRoles: SELF_SERVICE_ROLES,
    },
    parse(args) {
      const status = args.status ?? "unpaid";
      if (!["unpaid", "partial", "all_owing"].includes(status as string))
        return null;
      const level = optionalText(args, "level");
      if (level === null) return null;
      return { status, level };
    },
    async run(ctx, input) {
      const status = input.status as "unpaid" | "partial" | "all_owing";
      const level = input.level as string;
      const wanted =
        status === "all_owing"
          ? (["unpaid", "partial"] as const)
          : ([status] as const);
      const results = await Promise.all(
        wanted.map((s) => ctx.data.owingStudents(s)),
      );
      const rows = results
        .flatMap((r) => r.rows)
        .filter((r) => contains(r.level, level));
      const unfiltered = results.reduce((sum, r) => sum + r.total, 0);
      return {
        data: {
          count: level ? rows.length : unfiltered,
          items: rows
            .sort((a, b) => b.owing - a.owing)
            .slice(0, MAX_ITEMS)
            .map((r) => ({
              student: r.name,
              class: r.level,
              owing: money(r.owing),
              paid: money(r.paid),
            })),
          ...(results.some((r) => r.total > r.rows.length) && level
            ? { note: "Only the first 100 students per status were searched." }
            : {}),
        },
        link: {
          href: SCHOOL_LINKS.balances(
            ctx.tenantSlug,
            status === "all_owing" ? "unpaid" : status,
          ),
          label: "Open fee balances",
        },
      };
    },
  },
  {
    name: "get_my_results",
    description: "The signed-in student's published exam results.",
    parameters: { type: "object", properties: {} },
    suggestion: "How did I do in my results?",
    requires: { module: "examinations", roles: ["student"] },
    parse: noArgs,
    async run(ctx) {
      const rows = await ctx.data.ownResults();
      return {
        data: {
          count: rows.length,
          items: rows.slice(0, MAX_ITEMS).map((r) => ({
            assessment: r.title,
            score: r.score,
            outOf: r.max,
            passMark: r.passing,
            published: r.publishedAt,
          })),
        },
        link: {
          href: SCHOOL_LINKS.results(ctx.tenantSlug),
          label: "See my results",
        },
      };
    },
  },
  {
    name: "get_open_assessments",
    description: "Exams and quizzes the signed-in student can sit right now.",
    parameters: { type: "object", properties: {} },
    suggestion: "Do I have an exam open?",
    requires: { module: "examinations", roles: ["student"] },
    parse: noArgs,
    async run(ctx) {
      const rows = await ctx.data.openAssessments();
      return {
        data: {
          count: rows.length,
          items: rows.slice(0, MAX_ITEMS).map((r) => ({
            assessment: r.title,
            minutes: r.durationMinutes,
            closes: r.closesAt,
          })),
        },
        link: {
          href: SCHOOL_LINKS.sit(
            ctx.tenantSlug,
            rows.length === 1 ? rows[0].id : undefined,
          ),
          label: rows.length === 1 ? "Start the exam" : "Open Today",
        },
      };
    },
  },
  {
    name: "get_my_fees",
    description: "The signed-in student's own fee summary for this term.",
    parameters: { type: "object", properties: {} },
    suggestion: "Do I owe fees?",
    requires: { module: "finance", roles: ["student"] },
    parse: noArgs,
    async run(ctx) {
      const fees = await ctx.data.ownFees();
      return {
        data: {
          count: fees ? 1 : 0,
          items: fees
            ? [
                {
                  due: money(fees.amountDue),
                  paid: money(fees.amountPaid),
                  stillOwing: money(fees.balanceDue),
                },
              ]
            : [],
        },
        link: {
          href: SCHOOL_LINKS.myFees(ctx.tenantSlug),
          label: "See my fees",
        },
      };
    },
  },
  {
    name: "get_assessment_status",
    description:
      "Exams and quizzes the school has set up, with their status (draft, pending review, scheduled, active, completed) and when they open and close.",
    parameters: { type: "object", properties: {} },
    suggestion: "What exams are scheduled?",
    requires: {
      module: "examinations",
      permission: "examinations.assessment.read",
      notRoles: SELF_SERVICE_ROLES,
    },
    parse: noArgs,
    async run(ctx) {
      const rows = await ctx.data.assessmentStatus();
      const order = [
        "active",
        "scheduled",
        "pending_review",
        "changes_requested",
        "draft",
        "completed",
      ];
      const sorted = [...rows].sort(
        (a, b) => order.indexOf(a.status) - order.indexOf(b.status),
      );
      const byStatus: Record<string, number> = {};
      for (const row of rows)
        byStatus[row.status] = (byStatus[row.status] ?? 0) + 1;
      return {
        data: {
          count: rows.length,
          items: sorted.slice(0, MAX_ITEMS).map((r) => ({
            assessment: r.title,
            status: r.status,
            subject: r.subject,
            class: r.level,
            opens: r.opensAt,
            closes: r.closesAt,
          })),
          note: `By status: ${Object.entries(byStatus)
            .map(([k, v]) => `${k} ${v}`)
            .join(", ")}.`,
        },
        link: {
          href: SCHOOL_LINKS.assessments(ctx.tenantSlug),
          label: "Open assessments",
        },
      };
    },
  },
  {
    name: "get_school_calendar",
    description:
      "The school's academic sessions and terms with their start and end dates and which is current.",
    parameters: { type: "object", properties: {} },
    suggestion: "When does the term end?",
    requires: {},
    parse: noArgs,
    async run(ctx) {
      const { sessions, terms } = await ctx.data.calendar();
      return {
        data: {
          count: terms.length + sessions.length,
          items: [
            ...sessions.slice(0, 5).map((x) => ({
              kind: "session",
              name: x.name,
              starts: x.start,
              ends: x.end,
              status: x.status,
            })),
            ...terms.slice(0, 10).map((x) => ({
              kind: "term",
              name: x.name,
              session: x.session,
              starts: x.start,
              ends: x.end,
              status: x.status,
            })),
          ],
        },
        link: {
          href: SCHOOL_LINKS.calendar(ctx.tenantSlug),
          label: "Open the calendar",
        },
      };
    },
  },
  {
    name: "get_attendance_summary",
    description:
      "School-wide attendance for the last N days (default 30, at most 90): present, absent, late and the attendance rate, with the rate by class.",
    parameters: {
      type: "object",
      properties: {
        days: {
          type: "integer",
          minimum: 1,
          maximum: 90,
          description: "How many days back.",
        },
      },
    },
    suggestion: "How is attendance this month?",
    requires: {
      module: "attendance",
      permission: "attendance.record.read",
      notRoles: SELF_SERVICE_ROLES,
    },
    parse(args) {
      const days = args.days ?? 30;
      if (
        typeof days !== "number" ||
        !Number.isInteger(days) ||
        days < 1 ||
        days > 90
      )
        return null;
      return { days };
    },
    async run(ctx, input) {
      const summary = await ctx.data.attendanceSummary(input.days as number);
      return {
        data: {
          count: summary.total,
          items: [
            {
              from: summary.from,
              to: summary.to,
              present: summary.present,
              absent: summary.absent,
              late: summary.late,
              rate: summary.rate,
            },
            ...summary.byLevel
              .filter((l) => l.total > 0)
              .slice(0, 15)
              .map((l) => ({
                class: l.level,
                rate: l.rate,
                recorded: l.total,
              })),
          ],
        },
        link: {
          href: SCHOOL_LINKS.attendance(ctx.tenantSlug),
          label: "Open attendance",
        },
      };
    },
  },
  {
    name: "find_person",
    description:
      "Find a student, staff member or guardian by name. Returns only people the signed-in person is allowed to see.",
    parameters: {
      type: "object",
      properties: {
        name: { type: "string", description: "Part of the person's name." },
      },
      required: ["name"],
    },
    suggestion: "Find a student by name",
    requires: {
      anyPermission: [
        "records.student.read",
        "records.staff.read",
        "records.guardian.read",
      ],
      notRoles: SELF_SERVICE_ROLES,
    },
    parse(args) {
      const name = typeof args.name === "string" ? args.name.trim() : "";
      if (name.length < 2 || name.length > 60) return null;
      return { name };
    },
    async run(ctx, input) {
      const rows = await ctx.data.findPeople(input.name as string);
      return {
        data: {
          count: rows.length,
          items: rows
            .slice(0, 10)
            .map((r) => ({ type: r.kind, name: r.name, detail: r.detail })),
        },
        link: {
          href: SCHOOL_LINKS.records(ctx.tenantSlug),
          label: "Open records",
        },
      };
    },
  },
  {
    name: "get_children_results",
    description:
      "Published exam results for the signed-in parent's own linked children. Optionally narrow by a child's first or last name.",
    parameters: {
      type: "object",
      properties: { child: { type: "string", description: "A child's name." } },
    },
    suggestion: "How are my children doing in exams?",
    requires: { module: "examinations", roles: ["parent_guardian"] },
    parse(args) {
      const child = optionalText(args, "child");
      return child === null ? null : { child };
    },
    async run(ctx, input) {
      const rows = (await ctx.data.childrenResults()).filter((r) =>
        contains(r.studentName, input.child as string),
      );
      return {
        data: {
          count: rows.length,
          items: rows.slice(0, MAX_ITEMS).map((r) => ({
            child: r.studentName,
            assessment: r.title,
            score: r.score,
            outOf: r.max,
            passMark: r.passing,
            published: r.publishedAt,
          })),
        },
        link: { href: SCHOOL_LINKS.today(ctx.tenantSlug), label: "Open Today" },
      };
    },
  },
  {
    name: "get_children_fees",
    description:
      "Fee summary for the signed-in parent's own linked children. Optionally narrow by a child's first or last name.",
    parameters: {
      type: "object",
      properties: { child: { type: "string", description: "A child's name." } },
    },
    suggestion: "Do my children owe fees?",
    requires: { module: "finance", roles: ["parent_guardian"] },
    parse(args) {
      const child = optionalText(args, "child");
      return child === null ? null : { child };
    },
    async run(ctx, input) {
      const rows = (await ctx.data.childrenFees()).filter((r) =>
        contains(r.studentName, input.child as string),
      );
      return {
        data: {
          count: rows.length,
          items: rows.slice(0, MAX_ITEMS).map((r) => ({
            child: r.studentName,
            due: money(r.amountDue),
            paid: money(r.amountPaid),
            stillOwing: money(r.balanceDue),
            status: r.status,
          })),
        },
        link: { href: SCHOOL_LINKS.myFees(ctx.tenantSlug), label: "See fees" },
      };
    },
  },
];

function offered(ctx: SchoolToolContext) {
  return TOOLS.filter(({ requires }) => {
    if (requires.module && !ctx.modules.includes(requires.module)) return false;
    if (requires.permission && !ctx.permissions.includes(requires.permission))
      return false;
    if (
      requires.anyPermission &&
      !requires.anyPermission.some((code) => ctx.permissions.includes(code))
    )
      return false;
    if (requires.roles && !(ctx.role && requires.roles.includes(ctx.role)))
      return false;
    if (ctx.role && requires.notRoles?.includes(ctx.role)) return false;
    return true;
  });
}

export function schoolSuggestions(ctx: SchoolToolContext): string[] {
  return offered(ctx)
    .map((tool) => tool.suggestion)
    .slice(0, 3);
}

// Shrinks `items` until the serialised result fits the budget (AD-9).
export function fitResult(data: ToolData): ToolData {
  const out = { ...data, items: [...data.items] };
  while (
    out.items.length > 0 &&
    JSON.stringify(out).length > MAX_RESULT_CHARS
  ) {
    out.items.pop();
  }
  return out;
}

function mapFailure(error: unknown): "not_permitted" | "unavailable" {
  const message = error instanceof Error ? error.message : String(error);
  return /permission|not authori[sz]ed|denied|forbidden|access|scope/i.test(
    message,
  )
    ? "not_permitted"
    : "unavailable";
}

export function createSchoolTools(
  ctx: SchoolToolContext,
  audit?: (event: ToolAuditEvent) => void | Promise<void>,
): ToolRunner {
  const available = offered(ctx);

  async function record(tool: string, outcome: ToolAuditEvent["outcome"]) {
    try {
      await audit?.({ tool, outcome });
    } catch {
      // An audit hiccup must not change what the user is told.
    }
  }

  return {
    declarations(): ToolDeclaration[] {
      return available.map(({ name, description, parameters }) => ({
        name,
        description,
        parameters,
      }));
    },
    async run(name, args): Promise<ToolOutcome> {
      const tool = available.find((t) => t.name === name);
      // Not offered means not defined: the model gets the same answer as for a
      // tool that does not exist.
      if (!tool) return { ok: false, error: "not_found" };
      const input = tool.parse(args ?? {});
      if (!input) {
        await record(name, "failure");
        return { ok: false, error: "not_found" };
      }
      try {
        const result = await tool.run(ctx, input);
        await record(name, "success");
        return { ok: true, data: fitResult(result.data), link: result.link };
      } catch (error) {
        const reason = mapFailure(error);
        await record(name, reason === "not_permitted" ? "denied" : "failure");
        return { ok: false, error: reason };
      }
    },
  };
}
