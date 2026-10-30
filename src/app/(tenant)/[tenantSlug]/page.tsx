import { Suspense } from "react";
import { connection } from "next/server";

import { PageContentSkeleton } from "@/components/app/loading-states";
import { FeedbackMessage } from "@/components/ui/feedback-message";
import { DashboardCard } from "@/components/dashboard/dashboard-card";
import { DashboardCardGrid } from "@/components/dashboard/dashboard-card-grid";
import {
  resolveTenantContextBySlug,
  type TenantActorContext,
} from "@/lib/tenant/context";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { fetchStudentFeeBalances } from "@/features/finance/balance-list-query";
import { listAdmissionPeriods } from "@/features/admissions/period-queries";
import { listPublishedAssessmentResults } from "@/features/examinations/assessment-publication-actions";
import { listStudentOpenAssessments } from "@/features/examinations/assessment-session-actions";
import { getTenantAnalyticsSummary } from "@/features/analytics/analytics-queries";
import { TenantAnalyticsView } from "@/features/analytics/components/tenant-analytics-view";
import { getCurrentTenantBranding } from "@/features/branding/queries";
import {
  getOwnLinkedStudents,
  getOwnLinkedStudentsFeeSummary,
  listOwnLinkedStudentsPublishedResults,
} from "@/features/records/guardian-dashboard-queries";

function firstParam(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value;
}

// Story 9.4: this route is now the real, role-branching dashboard (AC2) -
// previously it rendered SchoolTenantSettings (relocated to /settings, see
// Resolved Decision 1) and every non-school_administrator role hit
// "Access unavailable" here. No shared "DashboardCardDefinition" list -
// each role's card set is genuinely different and small enough that a
// per-role render function is simpler and more honest than a generic
// indirection layer (Resolved Decision 12).

function TenantDashboardFallback() {
  return <PageContentSkeleton />;
}

function TenantAccessUnavailable() {
  return (
    <section className="mx-auto flex min-h-[60vh] w-full max-w-xl flex-col justify-center gap-4 px-6 py-16">
      <p className="text-sm font-medium uppercase tracking-[0.2em] text-muted-foreground">
        Access unavailable
      </p>
      <h1 className="text-3xl font-semibold tracking-normal">
        Workspace access is not ready.
      </h1>
      <p className="text-sm leading-6 text-muted-foreground">
        Your account is authenticated, but this workspace is not available for
        your profile.
      </p>
    </section>
  );
}

function TenantSuspendedState() {
  return (
    <section className="mx-auto flex min-h-[60vh] w-full max-w-xl flex-col justify-center gap-4 px-6 py-16">
      <p className="text-sm font-medium uppercase tracking-[0.2em] text-muted-foreground">
        Workspace suspended
      </p>
      <h1 className="text-3xl font-semibold tracking-normal">
        This school workspace is suspended.
      </h1>
      <p className="text-sm leading-6 text-muted-foreground">
        Protected school operations are unavailable until Platform reactivates this
        school.
      </p>
    </section>
  );
}

function DashboardHeading({ subtitle }: { subtitle: string }) {
  return (
    <div className="space-y-2">
      <p className="text-sm font-semibold uppercase tracking-normal text-primary">
        Dashboard
      </p>
      <h1 className="text-3xl font-semibold tracking-normal">Overview</h1>
      <p className="max-w-2xl text-sm leading-6 text-muted-foreground">
        {subtitle}
      </p>
    </div>
  );
}

// Module-disabled state shown only to admin-tier roles that reach this
// branch (school_administrator, ict_administrator) - ordinary roles simply
// never see the card for a module they don't have (AC2's "absent for
// ordinary users"); this notice is AC2's "authorized configuration users
// can see module state only in the correct context" (Resolved Decision 10).
function moduleDisabledNotice(moduleLabel: string) {
  return `The ${moduleLabel} module isn't active for this school yet. Enable it from Settings to start seeing this data.`;
}

// Shown to an ordinary staff role (Resolved Decision 10's "omit the card
// entirely" case) whose ENTIRE card set turned out to be module-gated off
// - code-review fix: omitting every card left a blank grid with zero
// explanation, distinct from the admin-tier moduleStateNotice case above.
function NoActiveModuleForRole({ moduleLabel }: { moduleLabel: string }) {
  return (
    <p className="text-sm text-muted-foreground">
      The {moduleLabel} module isn&apos;t active for your account yet. Contact
      your school administrator if you expect access.
    </p>
  );
}

// Code-review fix: a single balanceStatus filter can't express "positive
// outstanding balance" - balance_status is 'paid' | 'partial' | 'unpaid' |
// 'no_fees', and both 'partial' and 'unpaid' represent balance_due > 0.
// Shared by Accountant's own card and School Administrator's Finance card
// (a plain helper, not a composition-abstraction layer - Resolved
// Decision 12 only rules out a generic card-definition indirection).
async function countOutstandingBalances(
  supabase: Awaited<ReturnType<typeof createServerSupabaseClient>>,
  tenant: TenantActorContext["tenant"],
) {
  const [unpaid, partial] = await Promise.all([
    fetchStudentFeeBalances(supabase, tenant.id, tenant.slug, {
      search: "",
      status: "all",
      departmentId: "all",
      academicLevelId: "all",
      balanceStatus: "unpaid",
      page: 1,
      pageSize: 1,
    }),
    fetchStudentFeeBalances(supabase, tenant.id, tenant.slug, {
      search: "",
      status: "all",
      departmentId: "all",
      academicLevelId: "all",
      balanceStatus: "partial",
      page: 1,
      pageSize: 1,
    }),
  ]);
  return unpaid.totalCount + partial.totalCount;
}

async function SchoolAdministratorDashboard({
  context,
}: {
  context: TenantActorContext;
}) {
  const supabase = await createServerSupabaseClient();
  const { tenant, activeModuleSlugs } = context;

  const [{ count: studentCount }, { count: staffCount }] = await Promise.all([
    supabase
      .from("students")
      .select("id", { count: "exact", head: true })
      .eq("tenant_id", tenant.id),
    supabase
      .from("staff")
      .select("id", { count: "exact", head: true })
      .eq("tenant_id", tenant.id)
      .is("deleted_at", null),
  ]);

  const admissionsActive = activeModuleSlugs.includes("admissions");
  const periods = admissionsActive
    ? await listAdmissionPeriods({
        tenantId: tenant.id,
        tenantSlug: tenant.slug,
      })
    : [];
  const openPeriod = periods.find((period) => period.status === "open");

  // Code-review fix: Resolved Decision 10 promises a card slot (real data
  // or moduleStateNotice) for Finance and Examinations too, not just
  // Admissions - these two were missing entirely.
  const financeActive = activeModuleSlugs.includes("finance");
  const outstandingCount = financeActive
    ? await countOutstandingBalances(supabase, tenant)
    : 0;

  const examinationsActive = activeModuleSlugs.includes("examinations");
  let gradingCount = 0;
  if (examinationsActive) {
    const { data } = await supabase.rpc(
      "count_assessment_sessions_needing_grading",
      { p_tenant_id: tenant.id, p_tenant_slug: tenant.slug },
    );
    gradingCount = typeof data === "number" ? data : 0;
  }

  // User-requested: analytics folded directly into this dashboard rather
  // than living on a separate /{tenantSlug}/analytics page. Gated purely
  // by this function's own role branch (only school_administrator ever
  // reaches it) - the permission code this originally used was removed as
  // dead schema once the standalone page it gated was deleted.
  const [analyticsSummary, branding] = await Promise.all([
    getTenantAnalyticsSummary(tenant.id, tenant.slug, activeModuleSlugs),
    getCurrentTenantBranding(tenant.id),
  ]);

  return (
    <>
      <DashboardHeading subtitle="A school-wide summary across every enabled module." />
      <DashboardCardGrid>
        <DashboardCard
          title="Students"
          value={studentCount ?? 0}
          action={{
            label: "View students",
            href: `/${tenant.slug}/records/students`,
          }}
        />
        <DashboardCard
          title="Staff"
          value={staffCount ?? 0}
          action={{
            label: "View staff",
            href: `/${tenant.slug}/records/staff`,
          }}
        />
        {admissionsActive ? (
          <DashboardCard
            title="Applicants this cycle"
            value={openPeriod?.applicantCount ?? 0}
            scope={openPeriod ? openPeriod.title : "No open admission period"}
            action={{
              label: "Review applications",
              href: `/${tenant.slug}/admissions/applications`,
            }}
          />
        ) : (
          <DashboardCard
            title="Applicants this cycle"
            value="—"
            moduleStateNotice={moduleDisabledNotice("Admissions")}
          />
        )}
        {financeActive ? (
          <DashboardCard
            title="Students with outstanding balances"
            value={outstandingCount}
            action={{
              label: "View balances",
              href: `/${tenant.slug}/finance/balances`,
            }}
          />
        ) : (
          <DashboardCard
            title="Students with outstanding balances"
            value="—"
            moduleStateNotice={moduleDisabledNotice("Finance")}
          />
        )}
        {examinationsActive ? (
          <DashboardCard
            title="Assessments needing grading"
            value={gradingCount}
            action={{
              label: "Open Examinations",
              href: `/${tenant.slug}/examinations`,
            }}
          />
        ) : (
          <DashboardCard
            title="Assessments needing grading"
            value="—"
            moduleStateNotice={moduleDisabledNotice("Examinations")}
          />
        )}
      </DashboardCardGrid>

      <div className="space-y-3">
        <h2 className="text-lg font-semibold tracking-normal">Analytics</h2>
        <TenantAnalyticsView branding={branding} summary={analyticsSummary} />
      </div>
    </>
  );
}

async function IctAdministratorDashboard({
  context,
}: {
  context: TenantActorContext;
}) {
  const { tenant, activeModuleSlugs } = context;
  const examinationsActive = activeModuleSlugs.includes("examinations");
  let recoveryCount = 0;

  if (examinationsActive) {
    const supabase = await createServerSupabaseClient();
    const { data } = await supabase.rpc(
      "count_assessment_sessions_needing_recovery",
      { p_tenant_id: tenant.id, p_tenant_slug: tenant.slug },
    );
    recoveryCount = typeof data === "number" ? data : 0;
  }

  return (
    <>
      <DashboardHeading subtitle="Exam sessions that may need manual recovery." />
      <DashboardCardGrid>
        {examinationsActive ? (
          <DashboardCard
            title="Sessions needing recovery"
            value={recoveryCount}
            scope="Stuck past their expected end time"
            action={{
              label: "Open Examinations",
              href: `/${tenant.slug}/examinations`,
            }}
          />
        ) : (
          <DashboardCard
            title="Sessions needing recovery"
            value="—"
            moduleStateNotice={moduleDisabledNotice("Examinations")}
          />
        )}
      </DashboardCardGrid>
    </>
  );
}

async function HodDashboard({ context }: { context: TenantActorContext }) {
  const supabase = await createServerSupabaseClient();
  const { tenant, membership, activeModuleSlugs } = context;
  const scope = membership.scope as {
    departmentIds?: string[] | "*" | true;
  } | null;

  // Students: RLS (has_student_scope) already narrows this to the HOD's own
  // academic level/department automatically - no manual filter needed here,
  // matching student-list-query.ts's own established "trust RLS" comment.
  const studentsPromise = supabase
    .from("students")
    .select("id", { count: "exact", head: true })
    .eq("tenant_id", tenant.id);

  // Staff: NOT RLS-scoped (confirmed no has_staff_scope exists) - filtered
  // manually by the HOD's own department scope, unless unrestricted.
  const departmentIds = Array.isArray(scope?.departmentIds)
    ? scope.departmentIds
    : null;
  let staffQuery = supabase
    .from("staff")
    .select("id", { count: "exact", head: true })
    .eq("tenant_id", tenant.id)
    .is("deleted_at", null);
  if (departmentIds) {
    staffQuery = staffQuery.in("department_id", departmentIds);
  }

  const [{ count: studentCount }, { count: staffCount }] = await Promise.all([
    studentsPromise,
    staffQuery,
  ]);

  const examinationsActive = activeModuleSlugs.includes("examinations");
  let gradingCount = 0;
  if (examinationsActive) {
    const { data } = await supabase.rpc(
      "count_assessment_sessions_needing_grading",
      { p_tenant_id: tenant.id, p_tenant_slug: tenant.slug },
    );
    gradingCount = typeof data === "number" ? data : 0;
  }

  return (
    <>
      <DashboardHeading subtitle="Students and staff within your assigned scope." />
      <DashboardCardGrid>
        <DashboardCard
          title="Students in my scope"
          value={studentCount ?? 0}
          action={{
            label: "View students",
            href: `/${tenant.slug}/records/students`,
          }}
        />
        <DashboardCard
          title="Staff in my department"
          value={staffCount ?? 0}
          scope={departmentIds ? undefined : "Unrestricted"}
          action={{
            label: "View staff",
            href: `/${tenant.slug}/records/staff`,
          }}
        />
        {examinationsActive ? (
          <DashboardCard
            title="Assessments needing grading"
            value={gradingCount}
            action={{
              label: "Open Examinations",
              href: `/${tenant.slug}/examinations`,
            }}
          />
        ) : null}
      </DashboardCardGrid>
    </>
  );
}

async function TeacherDashboard({ context }: { context: TenantActorContext }) {
  const { tenant, activeModuleSlugs } = context;
  const examinationsActive = activeModuleSlugs.includes("examinations");
  let gradingCount = 0;

  if (examinationsActive) {
    const supabase = await createServerSupabaseClient();
    const { data } = await supabase.rpc(
      "count_assessment_sessions_needing_grading",
      { p_tenant_id: tenant.id, p_tenant_slug: tenant.slug },
    );
    gradingCount = typeof data === "number" ? data : 0;
  }

  return (
    <>
      <DashboardHeading subtitle="Submissions waiting on your review." />
      {examinationsActive ? (
        <DashboardCardGrid>
          <DashboardCard
            title="Assessments needing grading"
            value={gradingCount}
            scope="Within your assigned academic level/department"
            action={{
              label: "Open grading queue",
              href: `/${tenant.slug}/examinations`,
            }}
          />
        </DashboardCardGrid>
      ) : (
        <NoActiveModuleForRole moduleLabel="Examinations" />
      )}
    </>
  );
}

async function AccountantDashboard({
  context,
}: {
  context: TenantActorContext;
}) {
  const { tenant, activeModuleSlugs } = context;
  const financeActive = activeModuleSlugs.includes("finance");
  let outstandingCount = 0;

  if (financeActive) {
    const supabase = await createServerSupabaseClient();
    // Deliberately NOT getFinanceDashboardSummary - that RPC writes a
    // compliance audit row on every call (finance-queries.ts's own comment
    // forbids a second call site). This uses the same unaudited
    // list_student_fee_balances RPC the Balances page itself uses
    // (Resolved Decision 6).
    outstandingCount = await countOutstandingBalances(supabase, tenant);
  }

  if (!financeActive) {
    return (
      <>
        <DashboardHeading subtitle="Fee balances that still need collecting." />
        <NoActiveModuleForRole moduleLabel="Finance" />
      </>
    );
  }

  return (
    <>
      <DashboardHeading subtitle="Fee balances that still need collecting." />
      <DashboardCardGrid>
        <DashboardCard
          title="Students with outstanding balances"
          value={outstandingCount}
          action={{
            label: "View balances",
            href: `/${tenant.slug}/finance/balances`,
          }}
        />
      </DashboardCardGrid>
    </>
  );
}

async function AdmissionsOfficerDashboard({
  context,
}: {
  context: TenantActorContext;
}) {
  const { tenant, activeModuleSlugs } = context;
  const admissionsActive = activeModuleSlugs.includes("admissions");
  const periods = admissionsActive
    ? await listAdmissionPeriods({
        tenantId: tenant.id,
        tenantSlug: tenant.slug,
      })
    : [];
  const openPeriod = periods.find((period) => period.status === "open");

  if (!admissionsActive) {
    return (
      <>
        <DashboardHeading subtitle="Your current admission cycle at a glance." />
        <NoActiveModuleForRole moduleLabel="Admissions" />
      </>
    );
  }

  return (
    <>
      <DashboardHeading subtitle="Your current admission cycle at a glance." />
      <DashboardCardGrid>
        <DashboardCard
          title="Applicants this cycle"
          value={openPeriod?.applicantCount ?? 0}
          scope={openPeriod ? openPeriod.title : "No open admission period"}
          action={{
            label: "Review applications",
            href: `/${tenant.slug}/admissions/applications`,
          }}
        />
        <DashboardCard
          title="Current admission period"
          value={openPeriod?.title ?? "None open"}
          freshness={
            openPeriod?.closesAt
              ? `Closes ${new Date(openPeriod.closesAt).toLocaleDateString()}`
              : undefined
          }
          action={{
            label: "Manage periods",
            href: `/${tenant.slug}/admissions`,
          }}
        />
      </DashboardCardGrid>
    </>
  );
}

// Story 9.5: the student role holds essentially zero standard permissions
// (tenant.read only, by design - authorization for student-facing data is
// "is this genuinely your own linked record", resolved via auth.uid()
// inside a security definer RPC, never a permission code). Both cards
// below reuse already-built, already-working self-service RPCs -
// listPublishedAssessmentResults (examinations, already wired into
// /examinations/results) and the new get_own_student_fee_summary
// (finance) - neither duplicates any staff-facing query logic. Attendance
// and Announcements are honest "Coming soon" placeholders (see Resolved
// Decision 4): neither concept is built anywhere in this codebase, and
// they render unconditionally (no module gate) so a student is never left
// with a blank grid even when Examinations/Finance are both inactive.
async function StudentDashboard({ context }: { context: TenantActorContext }) {
  const { tenant, activeModuleSlugs } = context;

  const examinationsActive = activeModuleSlugs.includes("examinations");
  let resultsCount = 0;
  let latestResultLabel = "No published results yet";
  let openAssessmentsCount = 0;
  if (examinationsActive) {
    const [result, openAssessments] = await Promise.all([
      listPublishedAssessmentResults(tenant.id, tenant.slug),
      listStudentOpenAssessments(tenant.id, tenant.slug),
    ]);
    if (result.ok) {
      resultsCount = result.data.results.length;
      const latest = result.data.results[0];
      if (latest) {
        latestResultLabel =
          latest.totalScore !== null
            ? `Latest: ${latest.assessmentTitle} (${latest.totalScore}/${latest.maxPossibleScore})`
            : `Latest: ${latest.assessmentTitle}`;
      }
    }
    if (openAssessments.ok) {
      openAssessmentsCount = openAssessments.data.assessments.length;
    }
  }

  const financeActive = activeModuleSlugs.includes("finance");
  let feeBalanceDue: number | null = null;
  let feeBalanceStatus = "Not available";
  if (financeActive) {
    const supabase = await createServerSupabaseClient();
    const { data } = await supabase.rpc("get_own_student_fee_summary", {
      p_tenant_id: tenant.id,
      p_tenant_slug: tenant.slug,
    });
    const row = Array.isArray(data) ? data[0] : data;
    if (row) {
      feeBalanceDue = row.balance_due;
      feeBalanceStatus = row.balance_status;
    }
  }

  return (
    <>
      <DashboardHeading subtitle="Your own academic, exam, and fee summary." />
      <DashboardCardGrid>
        {examinationsActive ? (
          <DashboardCard
            title="Open assessments"
            value={openAssessmentsCount}
            scope={
              openAssessmentsCount > 0
                ? "Ready for you to start"
                : "Nothing open right now"
            }
            action={{
              label: "View assessments",
              href: `/${tenant.slug}/examinations/my-assessments`,
            }}
          />
        ) : null}
        {examinationsActive ? (
          <DashboardCard
            title="My results"
            value={resultsCount}
            scope={latestResultLabel}
            action={{
              label: "View results",
              href: `/${tenant.slug}/examinations/results`,
            }}
          />
        ) : null}
        {financeActive ? (
          <DashboardCard
            title="My fee balance"
            value={
              feeBalanceDue !== null ? feeBalanceDue.toLocaleString() : "—"
            }
            scope={feeBalanceStatus}
            action={{
              label: "View by category",
              href: `/${tenant.slug}/my-fees`,
            }}
          />
        ) : null}
        <DashboardCard title="Attendance" value="Coming soon" />
        <DashboardCard title="Announcements" value="Coming soon" />
      </DashboardCardGrid>
    </>
  );
}

// s13-5b: mirrors StudentDashboard's own reasoning one resolution hop
// deeper - the parent_guardian role holds essentially zero standard
// permissions (same "tenant.read only" pattern as student), so
// authorization here is "is this genuinely one of your own linked
// students," resolved via auth.uid() inside the get_own_linked_students*
// RPCs, never a permission code. A guardian can be linked to MULTIPLE
// students (unlike a student's 1:1 self-relationship), so this renders one
// compact section per linked student rather than one flat card set.
// Attendance and Announcements stay honest "Coming soon" placeholders,
// same as StudentDashboard - neither concept exists anywhere in this
// codebase yet (Resolved Decision 9). No drill-down beyond these per-
// student cards, no guardian-initiated payments, no notifications
// (Resolved Decision 12) - viewing only.
async function ParentGuardianDashboard({
  context,
}: {
  context: TenantActorContext;
}) {
  const { tenant, activeModuleSlugs } = context;
  const financeActive = activeModuleSlugs.includes("finance");
  const examinationsActive = activeModuleSlugs.includes("examinations");

  const [linkedStudents, feeSummaries, publishedResults] = await Promise.all([
    getOwnLinkedStudents(tenant.id, tenant.slug),
    financeActive ? getOwnLinkedStudentsFeeSummary(tenant.id, tenant.slug) : [],
    examinationsActive
      ? listOwnLinkedStudentsPublishedResults(tenant.id, tenant.slug)
      : [],
  ]);

  const feeByStudentId = new Map(
    feeSummaries.map((summary) => [summary.studentId, summary]),
  );
  const resultsByStudentId = new Map<
    string,
    (typeof publishedResults)[number][]
  >();
  for (const result of publishedResults) {
    const existing = resultsByStudentId.get(result.studentId) ?? [];
    existing.push(result);
    resultsByStudentId.set(result.studentId, existing);
  }

  return (
    <>
      <DashboardHeading subtitle="Your linked students' academic, exam, and fee summary." />
      {linkedStudents.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          No students are linked to your guardian account yet. Contact the
          school to have a student linked to you.
        </p>
      ) : (
        <div className="space-y-6">
          {linkedStudents.map((student) => {
            const fee = feeByStudentId.get(student.studentId);
            const results = resultsByStudentId.get(student.studentId) ?? [];
            const latest = results[0];

            return (
              <div className="space-y-3" key={student.studentId}>
                <h3 className="text-base font-semibold tracking-normal">
                  {student.firstName} {student.lastName}
                  <span className="ml-2 text-sm font-normal text-muted-foreground">
                    {student.relationshipLabel}
                    {student.isPrimaryContact ? " · Primary contact" : ""}
                  </span>
                </h3>
                <DashboardCardGrid>
                  {examinationsActive ? (
                    <DashboardCard
                      scope={
                        latest
                          ? `Latest: ${latest.assessmentTitle}${
                              latest.totalScore !== null
                                ? ` (${latest.totalScore}/${latest.maxPossibleScore})`
                                : ""
                            }`
                          : "No published results yet"
                      }
                      title="Results"
                      value={results.length}
                    />
                  ) : null}
                  {financeActive ? (
                    <DashboardCard
                      scope={fee?.balanceStatus ?? "Not available"}
                      title="Fee balance"
                      value={fee ? fee.balanceDue.toLocaleString() : "—"}
                      action={{
                        label: "View by category",
                        href: `/${tenant.slug}/my-fees`,
                      }}
                    />
                  ) : null}
                  <DashboardCard title="Attendance" value="Coming soon" />
                  <DashboardCard title="Announcements" value="Coming soon" />
                </DashboardCardGrid>
              </div>
            );
          })}
        </div>
      )}
      <div className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">
        Need help with any of this? Contact your school directly - there is no
        in-app support request yet.
      </div>
    </>
  );
}

function NoDashboardYet() {
  return (
    <>
      <DashboardHeading subtitle="Nothing role-specific to show yet." />
      <p className="text-sm text-muted-foreground">
        There&apos;s no dashboard content configured for your role yet.
      </p>
    </>
  );
}

async function TenantDashboardContent({
  params,
  searchParams,
}: {
  params: Promise<{ tenantSlug: string }>;
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  await connection();
  const { tenantSlug } = await params;
  const resolvedSearchParams = (await searchParams) ?? {};
  const status = firstParam(resolvedSearchParams.status);

  const context = await resolveTenantContextBySlug(tenantSlug, {
    allowSetupTenant: true,
    allowSuspendedTenant: true,
  });

  if (!context.ok) {
    return <TenantAccessUnavailable />;
  }

  if (context.data.tenant.status === "suspended") {
    return <TenantSuspendedState />;
  }

  const roleTemplateSlug = context.data.membership.roleTemplateSlug;

  return (
    <section className="mx-auto w-full max-w-6xl space-y-6 px-6 py-10 lg:px-8">
      {status === "account-activated" ? (
        <FeedbackMessage tone="success">
          Your account is now active. Welcome to{" "}
          {context.data.tenant.displayName ?? tenantSlug}.
        </FeedbackMessage>
      ) : null}
      {roleTemplateSlug === "school_administrator" ? (
        <SchoolAdministratorDashboard context={context.data} />
      ) : roleTemplateSlug === "ict_administrator" ? (
        <IctAdministratorDashboard context={context.data} />
      ) : roleTemplateSlug === "hod" ? (
        <HodDashboard context={context.data} />
      ) : roleTemplateSlug === "teacher" ? (
        <TeacherDashboard context={context.data} />
      ) : roleTemplateSlug === "accountant" ? (
        <AccountantDashboard context={context.data} />
      ) : roleTemplateSlug === "admissions_officer" ? (
        <AdmissionsOfficerDashboard context={context.data} />
      ) : roleTemplateSlug === "student" ? (
        <StudentDashboard context={context.data} />
      ) : roleTemplateSlug === "parent_guardian" ? (
        <ParentGuardianDashboard context={context.data} />
      ) : (
        <NoDashboardYet />
      )}
    </section>
  );
}

export default function TenantDashboardPage({
  params,
  searchParams,
}: {
  params: Promise<{ tenantSlug: string }>;
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  return (
    <Suspense fallback={<TenantDashboardFallback />}>
      <TenantDashboardContent params={params} searchParams={searchParams} />
    </Suspense>
  );
}
