import "server-only";

import { createServerSupabaseClient } from "@/lib/supabase/server";
import type { TenantActorContext } from "@/lib/tenant/context";
import { fetchStudentFeeBalances } from "@/features/finance/balance-list-query";
import { listAdmissionPeriods } from "@/features/admissions/period-queries";
import { listPublishedAssessmentResults } from "@/features/examinations/assessment-publication-actions";
import { listStudentOpenAssessments } from "@/features/examinations/assessment-session-actions";
import { listPendingAssessmentReviews } from "@/features/examinations/pending-assessment-reviews-query";
import { listPendingRoleApprovalRequests } from "@/features/custom-roles/custom-roles-queries";
import {
  getOwnLinkedStudents,
  getOwnLinkedStudentsFeeSummary,
  listOwnLinkedStudentsPublishedResults,
} from "@/features/records/guardian-dashboard-queries";

// Today replaces the eight role-switched dashboards. Instead of branching on
// the role slug, every source below is gated on the module being active and
// the viewer holding the permission the source page itself checks - so a
// custom role sees exactly the work its permissions let it act on.

export type DeskItem = {
  id: string;
  // "act": something waiting on the viewer. "note": worth knowing, nothing
  // to do. Act items are ordered before notes.
  kind: "act" | "note";
  area: string;
  title: string;
  detail: string;
  count: number | null;
  href: string;
  actionLabel: string;
  since: string | null;
};

export type DeskFigure = {
  label: string;
  value: string;
  href: string | null;
};

export type DeskResult = {
  items: DeskItem[];
  figures: DeskFigure[];
  // Sources that failed to load. Listed on the page so an empty queue never
  // silently hides a broken source.
  unavailable: string[];
};

type Supabase = Awaited<ReturnType<typeof createServerSupabaseClient>>;

function has(context: TenantActorContext, code: string) {
  return context.membership.permissionCodes.includes(code);
}

function active(context: TenantActorContext, moduleSlug: string) {
  return context.activeModuleSlugs.includes(moduleSlug);
}

function plural(count: number, one: string, many: string) {
  return `${count} ${count === 1 ? one : many}`;
}

async function markingItems(
  supabase: Supabase,
  context: TenantActorContext,
): Promise<DeskItem[]> {
  const { tenant } = context;
  const { data, error } = await supabase.rpc("list_desk_marking_queue", {
    p_tenant_id: tenant.id,
    p_tenant_slug: tenant.slug,
  });
  if (error) throw error;

  type Row = {
    assessment_id: string;
    assessment_title: string;
    waiting_count: number;
    oldest_submitted_at: string | null;
  };

  return ((data ?? []) as Row[]).map((row) => ({
    id: `mark-${row.assessment_id}`,
    kind: "act",
    area: "Assessments",
    title: `Mark ${row.assessment_title}`,
    detail: `${plural(row.waiting_count, "script", "scripts")} submitted and waiting for a mark.`,
    count: row.waiting_count,
    href: `/${tenant.slug}/examinations/assessments/${row.assessment_id}/grading`,
    actionLabel: "Start marking",
    since: row.oldest_submitted_at,
  }));
}

async function recoveryItems(
  supabase: Supabase,
  context: TenantActorContext,
): Promise<DeskItem[]> {
  const { tenant } = context;
  const { data, error } = await supabase.rpc(
    "count_assessment_sessions_needing_recovery",
    { p_tenant_id: tenant.id, p_tenant_slug: tenant.slug },
  );
  if (error) throw error;
  const count = typeof data === "number" ? data : 0;
  if (count === 0) return [];
  return [
    {
      id: "recovery",
      kind: "act",
      area: "Assessments",
      title: "Recover stuck exam sittings",
      detail: `${plural(count, "sitting is", "sittings are")} past the expected end time and still open.`,
      count,
      href: `/${tenant.slug}/examinations/assessments`,
      actionLabel: "Open sittings",
      since: null,
    },
  ];
}

async function approvalItems(context: TenantActorContext): Promise<DeskItem[]> {
  const { tenant } = context;
  const items: DeskItem[] = [];

  if (
    active(context, "examinations") &&
    has(context, "examinations.assessment.approve") &&
    has(context, "examinations.assessment.read")
  ) {
    const reviews = await listPendingAssessmentReviews(tenant.id);
    if (reviews === null) throw new Error("ASSESSMENT_REVIEWS_FAILED");
    for (const review of reviews) {
      items.push({
        id: `review-${review.id}`,
        kind: "act",
        area: "Approvals",
        title: `Approve ${review.title}`,
        detail: review.submittedByName
          ? `Sent for approval by ${review.submittedByName}.`
          : "Sent for approval.",
        count: null,
        href: `/${tenant.slug}/approvals`,
        actionLabel: "Review",
        since: review.submittedAt,
      });
    }
  }

  if (
    active(context, "custom_role_templates") &&
    has(context, "custom_role.manage")
  ) {
    const requests = await listPendingRoleApprovalRequests(
      tenant.id,
      tenant.slug,
    );
    for (const request of requests) {
      const name = request.proposedState.name ?? "a custom role";
      items.push({
        id: `role-${request.id}`,
        kind: "act",
        area: "Approvals",
        title:
          request.action === "delete"
            ? `Approve removing ${name}`
            : request.action === "edit"
              ? `Approve changes to ${name}`
              : `Approve new role ${name}`,
        detail: request.proposedByName
          ? `Proposed by ${request.proposedByName}.`
          : "Proposed by another administrator.",
        count: null,
        href: `/${tenant.slug}/approvals`,
        actionLabel: "Review",
        since: request.createdAt,
      });
    }
  }

  return items;
}

async function intakeItems(
  supabase: Supabase,
  context: TenantActorContext,
): Promise<{ items: DeskItem[]; figure: DeskFigure | null }> {
  const { tenant } = context;
  const periods = await listAdmissionPeriods({
    tenantId: tenant.id,
    tenantSlug: tenant.slug,
  });
  const open = periods.filter((period) => period.status === "open");
  const items: DeskItem[] = [];

  for (const period of open) {
    const { count, error } = await supabase
      .from("admissions_application_completeness")
      .select("prospect_id", { count: "exact", head: true })
      .eq("tenant_id", tenant.id)
      .eq("admission_period_id", period.id)
      .in("status", ["applied", "under_review"]);
    if (error) throw error;
    if (!count) continue;
    items.push({
      id: `intake-${period.id}`,
      kind: "act",
      area: "Intake",
      title: `Decide on ${period.title} applications`,
      detail: `${plural(count, "applicant is", "applicants are")} waiting for a decision.`,
      count,
      href: `/${tenant.slug}/admissions/applications?period=${period.id}`,
      actionLabel: "Review applicants",
      since: null,
    });
  }

  const current = open[0] ?? null;
  return {
    items,
    figure: current
      ? {
          label: `Applicants, ${current.title}`,
          value: String(current.applicantCount ?? 0),
          href: `/${tenant.slug}/admissions/applications?period=${current.id}`,
        }
      : null,
  };
}

async function outstandingFigure(
  supabase: Supabase,
  context: TenantActorContext,
): Promise<{ items: DeskItem[]; figure: DeskFigure }> {
  const { tenant } = context;
  const base = {
    search: "",
    status: "all",
    departmentId: "all",
    academicLevelId: "all",
    page: 1,
    pageSize: 1,
  } as const;
  const [unpaid, partial] = await Promise.all([
    fetchStudentFeeBalances(supabase, tenant.id, tenant.slug, {
      ...base,
      balanceStatus: "unpaid",
    }),
    fetchStudentFeeBalances(supabase, tenant.id, tenant.slug, {
      ...base,
      balanceStatus: "partial",
    }),
  ]);
  const owing = unpaid.totalCount + partial.totalCount;
  const items: DeskItem[] =
    unpaid.totalCount > 0
      ? [
          {
            id: "fees-unpaid",
            kind: "act",
            area: "Ledger",
            title: "Follow up unpaid fees",
            detail: `${plural(unpaid.totalCount, "student has", "students have")} paid nothing towards this term.`,
            count: unpaid.totalCount,
            href: `/${tenant.slug}/finance/balances?balanceStatus=unpaid`,
            actionLabel: "See who",
            since: null,
          },
        ]
      : [];
  return {
    items,
    figure: {
      label: "Students owing",
      value: String(owing),
      href: `/${tenant.slug}/finance/balances`,
    },
  };
}

async function headcountFigures(
  supabase: Supabase,
  context: TenantActorContext,
): Promise<DeskFigure[]> {
  const { tenant } = context;
  const figures: DeskFigure[] = [];
  const readsStudents =
    has(context, "records.student.read") ||
    has(context, "records.student.manage");
  const readsStaff =
    has(context, "records.staff.read") || has(context, "records.staff.manage");

  const [students, staff] = await Promise.all([
    readsStudents
      ? supabase
          .from("students")
          .select("id", { count: "exact", head: true })
          .eq("tenant_id", tenant.id)
      : null,
    readsStaff
      ? supabase
          .from("staff")
          .select("id", { count: "exact", head: true })
          .eq("tenant_id", tenant.id)
          .is("deleted_at", null)
      : null,
  ]);

  if (students && !students.error) {
    figures.push({
      label: "Students",
      value: String(students.count ?? 0),
      href: `/${tenant.slug}/records/students`,
    });
  }
  if (staff && !staff.error) {
    figures.push({
      label: "Staff",
      value: String(staff.count ?? 0),
      href: `/${tenant.slug}/records/staff`,
    });
  }
  return figures;
}

function formatScore(score: number | null, max: number | null) {
  return score !== null && max !== null ? `${score}/${max}` : null;
}

async function studentItems(
  supabase: Supabase,
  context: TenantActorContext,
): Promise<{ items: DeskItem[]; figures: DeskFigure[] }> {
  const { tenant } = context;
  const items: DeskItem[] = [];
  const figures: DeskFigure[] = [];

  if (active(context, "examinations")) {
    const [open, results] = await Promise.all([
      listStudentOpenAssessments(tenant.id, tenant.slug),
      listPublishedAssessmentResults(tenant.id, tenant.slug),
    ]);
    if (open.ok) {
      for (const assessment of open.data.assessments) {
        items.push({
          id: `sit-${assessment.id}`,
          kind: "act",
          area: "Assessments",
          title: `Sit ${assessment.title}`,
          detail:
            "Open now. Start when you are ready; the timer begins when you do.",
          count: null,
          href: `/exam/${tenant.slug}/${assessment.id}`,
          actionLabel: "Start",
          since: null,
        });
      }
    }
    if (results.ok) {
      const latest = results.data.results[0];
      if (latest) {
        const score = formatScore(latest.totalScore, latest.maxPossibleScore);
        items.push({
          id: `result-${latest.assessmentId}`,
          kind: "note",
          area: "Results",
          title: `${latest.assessmentTitle} result is out`,
          detail: score
            ? `You scored ${score}.`
            : "Your result has been published.",
          count: null,
          href: `/${tenant.slug}/examinations/results/${latest.assessmentId}`,
          actionLabel: "See result",
          since: null,
        });
      }
      figures.push({
        label: "Results published",
        value: String(results.data.results.length),
        href: `/${tenant.slug}/examinations/results`,
      });
    }
  }

  if (active(context, "finance")) {
    const { data } = await supabase.rpc("get_own_student_fee_summary", {
      p_tenant_id: tenant.id,
      p_tenant_slug: tenant.slug,
    });
    const row = Array.isArray(data) ? data[0] : data;
    if (row && Number(row.balance_due) > 0) {
      items.push({
        id: "own-fees",
        kind: "act",
        area: "Fees",
        title: "Fees still owing",
        detail: `${Number(row.balance_due).toLocaleString()} left to pay this term.`,
        count: null,
        href: `/${tenant.slug}/my-fees`,
        actionLabel: "See fees",
        since: null,
      });
    }
    if (row) {
      figures.push({
        label: "Fees owing",
        value: Number(row.balance_due).toLocaleString(),
        href: `/${tenant.slug}/my-fees`,
      });
    }
  }

  return { items, figures };
}

async function guardianItems(
  context: TenantActorContext,
): Promise<{ items: DeskItem[]; figures: DeskFigure[] }> {
  const { tenant } = context;
  const financeActive = active(context, "finance");
  const examinationsActive = active(context, "examinations");
  const [children, fees, results] = await Promise.all([
    getOwnLinkedStudents(tenant.id, tenant.slug),
    financeActive ? getOwnLinkedStudentsFeeSummary(tenant.id, tenant.slug) : [],
    examinationsActive
      ? listOwnLinkedStudentsPublishedResults(tenant.id, tenant.slug)
      : [],
  ]);

  const items: DeskItem[] = [];
  for (const child of children) {
    const fee = fees.find((summary) => summary.studentId === child.studentId);
    if (fee && fee.balanceDue > 0) {
      items.push({
        id: `child-fees-${child.studentId}`,
        kind: "act",
        area: "Fees",
        title: `${child.firstName}'s fees`,
        detail: `${fee.balanceDue.toLocaleString()} left to pay this term.`,
        count: null,
        href: `/${tenant.slug}/my-fees`,
        actionLabel: "See fees",
        since: null,
      });
    }
    const latest = results.find(
      (result) => result.studentId === child.studentId,
    );
    if (latest) {
      const score = formatScore(latest.totalScore, latest.maxPossibleScore);
      items.push({
        id: `child-result-${child.studentId}-${latest.assessmentTitle}`,
        kind: "note",
        area: "Results",
        title: `${child.firstName}: ${latest.assessmentTitle}`,
        detail: score ? `Scored ${score}.` : "Result published.",
        count: null,
        href: `/${tenant.slug}`,
        actionLabel: "Open",
        since: null,
      });
    }
  }

  return {
    items,
    figures: [
      {
        label: children.length === 1 ? "Child linked" : "Children linked",
        value: String(children.length),
        href: null,
      },
    ],
  };
}

export async function loadDesk(
  context: TenantActorContext,
): Promise<DeskResult> {
  const supabase = await createServerSupabaseClient();
  const role = context.membership.roleTemplateSlug;
  const items: DeskItem[] = [];
  const figures: DeskFigure[] = [];
  const unavailable: string[] = [];

  async function source<T>(
    label: string,
    load: () => Promise<T>,
  ): Promise<T | null> {
    try {
      return await load();
    } catch (error) {
      console.error(`[desk] ${label} failed:`, error);
      unavailable.push(label);
      return null;
    }
  }

  if (role === "student") {
    const own = await source("your work", () =>
      studentItems(supabase, context),
    );
    if (own) {
      items.push(...own.items);
      figures.push(...own.figures);
    }
    return { items, figures, unavailable };
  }

  if (role === "parent_guardian") {
    const family = await source("your family", () => guardianItems(context));
    if (family) {
      items.push(...family.items);
      figures.push(...family.figures);
    }
    return { items, figures, unavailable };
  }

  const examinations = active(context, "examinations");
  const [marking, recovery, approvals, intake, fees, headcount] =
    await Promise.all([
      examinations && has(context, "examinations.assessment.grade")
        ? source("marking", () => markingItems(supabase, context))
        : null,
      examinations && role === "ict_administrator"
        ? source("exam sittings", () => recoveryItems(supabase, context))
        : null,
      source("approvals", () => approvalItems(context)),
      active(context, "admissions") &&
      (has(context, "admissions.periods.read") ||
        has(context, "admissions.periods.manage"))
        ? source("intake", () => intakeItems(supabase, context))
        : null,
      active(context, "finance") && has(context, "finance.balances.read")
        ? source("fees", () => outstandingFigure(supabase, context))
        : null,
      source("headcount", () => headcountFigures(supabase, context)),
    ]);

  items.push(
    ...(approvals ?? []),
    ...(marking ?? []),
    ...(recovery ?? []),
    ...(intake?.items ?? []),
    ...(fees?.items ?? []),
  );
  figures.push(...(headcount ?? []));
  if (intake?.figure) figures.push(intake.figure);
  if (fees) figures.push(fees.figure);

  return { items, figures, unavailable };
}
