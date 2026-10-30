import { Suspense } from "react";
import Link from "next/link";
import { connection } from "next/server";

import { Badge } from "@/components/ui/badge";
import { PageContentSkeleton } from "@/components/app/loading-states";
import { resolveTenantContextBySlug } from "@/lib/tenant/context";
import { formatAmount } from "@/features/finance/format-amount";
import { fetchPaymentSubaccountStatus } from "@/features/finance/finance-queries";
import { OnlinePaymentStatusBanner } from "@/features/finance/components/online-payment-status-banner";
import { PayOnlineControl } from "@/features/finance/components/pay-online-control";
import {
  getOwnLinkedStudentsFeeCategoryBreakdown,
  getOwnStudentFeeCategoryBreakdown,
  getOwnStudentFeeCategoryNextInstallments,
  getOwnStudentFeeSummary,
} from "@/features/finance/own-fee-category-queries";
import {
  getOwnLinkedStudents,
  getOwnLinkedStudentsFeeCategoryNextInstallments,
  getOwnLinkedStudentsFeeSummary,
} from "@/features/records/guardian-dashboard-queries";

function MyFeesFallback() {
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

function ModuleDisabledState() {
  return (
    <section className="mx-auto flex min-h-[60vh] w-full max-w-xl flex-col justify-center gap-4 px-6 py-16">
      <p className="text-sm font-medium uppercase tracking-[0.2em] text-muted-foreground">
        Module disabled
      </p>
      <h1 className="text-3xl font-semibold tracking-normal">
        Finance is not enabled for this school.
      </h1>
      <p className="text-sm leading-6 text-muted-foreground">
        Ask a School Administrator to activate the Finance module.
      </p>
    </section>
  );
}

function NotAvailableState() {
  return (
    <section className="mx-auto flex min-h-[60vh] w-full max-w-xl flex-col justify-center gap-4 px-6 py-16">
      <p className="text-sm font-medium uppercase tracking-[0.2em] text-muted-foreground">
        Not available
      </p>
      <h1 className="text-3xl font-semibold tracking-normal">
        No fee information to show.
      </h1>
      <p className="text-sm leading-6 text-muted-foreground">
        This page isn&rsquo;t available for your account right now.
      </p>
    </section>
  );
}

function balanceStatusVariant(status: string) {
  if (status === "paid") return "success" as const;
  if (status === "unpaid") return "destructive" as const;
  return "default" as const;
}

// Due-only breakdown - see 000124's own header (and the page copy below)
// for why the paid side stays a single aggregate figure rather than a
// per-category split: payments carry no fee_category_id in this codebase
// today, so there is no real record of which category a payment covered.
function FeeCategoryBreakdown({
  rows,
}: {
  rows: { feeCategoryId: string; feeCategoryName: string; amountDue: number }[];
}) {
  if (rows.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        No fee categories apply yet.
      </p>
    );
  }

  return (
    <ul className="divide-y rounded-lg border">
      {rows.map((row) => (
        <li
          className="flex items-center justify-between gap-4 px-4 py-3 text-sm"
          key={row.feeCategoryId}
        >
          <span className="font-medium">{row.feeCategoryName}</span>
          <span className="text-muted-foreground">
            {formatAmount(row.amountDue)} due
          </span>
        </li>
      ))}
    </ul>
  );
}

function AggregateSummary({
  summary,
}: {
  summary: {
    amountDue: number;
    amountPaid: number;
    balanceDue: number;
    balanceStatus: string;
  } | null;
}) {
  return (
    <div className="grid gap-3 sm:grid-cols-3">
      <div className="rounded-lg border p-4">
        <p className="text-xs text-muted-foreground">Total due</p>
        <p className="text-lg font-semibold">
          {summary ? formatAmount(summary.amountDue) : "—"}
        </p>
      </div>
      <div className="rounded-lg border p-4">
        <p className="text-xs text-muted-foreground">Total paid</p>
        <p className="text-lg font-semibold">
          {summary ? formatAmount(summary.amountPaid) : "—"}
        </p>
      </div>
      <div className="rounded-lg border p-4">
        <p className="text-xs text-muted-foreground">Balance</p>
        <p className="text-lg font-semibold">
          {summary ? formatAmount(summary.balanceDue) : "—"}
        </p>
        {summary ? (
          <Badge
            className="mt-1"
            variant={balanceStatusVariant(summary.balanceStatus)}
          >
            {summary.balanceStatus}
          </Badge>
        ) : null}
      </div>
    </div>
  );
}

async function StudentFees({
  tenantId,
  tenantSlug,
}: {
  tenantId: string;
  tenantSlug: string;
}) {
  const [summary, categoryBreakdown, nextInstallments, subaccountStatus] =
    await Promise.all([
      getOwnStudentFeeSummary(tenantId, tenantSlug),
      getOwnStudentFeeCategoryBreakdown(tenantId, tenantSlug),
      getOwnStudentFeeCategoryNextInstallments(tenantId, tenantSlug),
      fetchPaymentSubaccountStatus(tenantId, tenantSlug),
    ]);

  if (!summary && categoryBreakdown.length === 0) {
    return <NotAvailableState />;
  }

  return (
    <section className="mx-auto w-full max-w-3xl space-y-8 px-6 py-10 lg:px-8">
      <div className="space-y-2">
        <Link
          className="text-sm text-muted-foreground underline-offset-4 hover:underline"
          href={`/${tenantSlug}`}
        >
          ← Back to dashboard
        </Link>
        <p className="text-sm font-semibold uppercase tracking-normal text-primary">
          Finance
        </p>
        <h1 className="text-3xl font-semibold tracking-normal">My fees</h1>
        <p className="max-w-2xl text-sm leading-6 text-muted-foreground">
          What you owe, broken down by category. Payments aren&rsquo;t yet
          recorded against a specific category, so the total paid and balance
          below stay combined across all categories.
        </p>
      </div>

      <OnlinePaymentStatusBanner balanceDue={summary?.balanceDue ?? 0} />

      <AggregateSummary summary={summary} />

      {summary && nextInstallments.length > 0 ? (
        <div className="flex flex-wrap gap-3">
          {nextInstallments.map((row) => (
            <PayOnlineControl
              balanceDue={row.balanceDue}
              feeCategoryId={row.feeCategoryId}
              feeCategoryName={row.feeCategoryName}
              key={row.feeCategoryId}
              nextInstallmentAmount={row.nextInstallmentAmount}
              studentId={summary.studentId}
              subaccountStatus={subaccountStatus}
              tenantId={tenantId}
              tenantSlug={tenantSlug}
            />
          ))}
        </div>
      ) : null}

      <div className="space-y-3">
        <h2 className="text-lg font-semibold">By category</h2>
        <FeeCategoryBreakdown rows={categoryBreakdown} />
      </div>
    </section>
  );
}

async function ParentFees({
  tenantId,
  tenantSlug,
}: {
  tenantId: string;
  tenantSlug: string;
}) {
  const [
    linkedStudents,
    feeSummaries,
    categoryBreakdown,
    nextInstallments,
    subaccountStatus,
  ] = await Promise.all([
    getOwnLinkedStudents(tenantId, tenantSlug),
    getOwnLinkedStudentsFeeSummary(tenantId, tenantSlug),
    getOwnLinkedStudentsFeeCategoryBreakdown(tenantId, tenantSlug),
    getOwnLinkedStudentsFeeCategoryNextInstallments(tenantId, tenantSlug),
    fetchPaymentSubaccountStatus(tenantId, tenantSlug),
  ]);

  const feeByStudentId = new Map(
    feeSummaries.map((summary) => [summary.studentId, summary]),
  );
  const categoriesByStudentId = new Map<string, typeof categoryBreakdown>();
  for (const row of categoryBreakdown) {
    const existing = categoriesByStudentId.get(row.studentId) ?? [];
    existing.push(row);
    categoriesByStudentId.set(row.studentId, existing);
  }
  const nextInstallmentsByStudentId = new Map<
    string,
    typeof nextInstallments
  >();
  for (const row of nextInstallments) {
    const existing = nextInstallmentsByStudentId.get(row.studentId) ?? [];
    existing.push(row);
    nextInstallmentsByStudentId.set(row.studentId, existing);
  }

  return (
    <section className="mx-auto w-full max-w-3xl space-y-8 px-6 py-10 lg:px-8">
      <div className="space-y-2">
        <Link
          className="text-sm text-muted-foreground underline-offset-4 hover:underline"
          href={`/${tenantSlug}`}
        >
          ← Back to dashboard
        </Link>
        <p className="text-sm font-semibold uppercase tracking-normal text-primary">
          Finance
        </p>
        <h1 className="text-3xl font-semibold tracking-normal">Family fees</h1>
        <p className="max-w-2xl text-sm leading-6 text-muted-foreground">
          What each of your linked students owes, broken down by category.
          Payments aren&rsquo;t yet recorded against a specific category, so the
          total paid and balance for each student stay combined across all
          categories.
        </p>
      </div>

      <OnlinePaymentStatusBanner
        balanceDue={feeSummaries.reduce((sum, s) => sum + s.balanceDue, 0)}
      />

      {linkedStudents.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          No students are linked to your guardian account yet. Contact the
          school to have a student linked to you.
        </p>
      ) : (
        <div className="space-y-8">
          {linkedStudents.map((student) => {
            const studentSummary = feeByStudentId.get(student.studentId);
            return (
              <div className="space-y-3" key={student.studentId}>
                <h2 className="text-lg font-semibold tracking-normal">
                  {student.firstName} {student.lastName}
                </h2>
                <AggregateSummary summary={studentSummary ?? null} />
                {studentSummary &&
                (nextInstallmentsByStudentId.get(student.studentId)?.length ??
                  0) > 0 ? (
                  <div className="flex flex-wrap gap-3">
                    {(
                      nextInstallmentsByStudentId.get(student.studentId) ?? []
                    ).map((row) => (
                      <PayOnlineControl
                        balanceDue={row.balanceDue}
                        feeCategoryId={row.feeCategoryId}
                        feeCategoryName={row.feeCategoryName}
                        key={row.feeCategoryId}
                        nextInstallmentAmount={row.nextInstallmentAmount}
                        studentId={student.studentId}
                        subaccountStatus={subaccountStatus}
                        tenantId={tenantId}
                        tenantSlug={tenantSlug}
                      />
                    ))}
                  </div>
                ) : null}
                <FeeCategoryBreakdown
                  rows={categoriesByStudentId.get(student.studentId) ?? []}
                />
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

async function MyFeesPageContent({
  params,
}: {
  params: Promise<{ tenantSlug: string }>;
}) {
  await connection();
  const { tenantSlug } = await params;

  const context = await resolveTenantContextBySlug(tenantSlug, {
    allowSetupTenant: true,
    allowSuspendedTenant: true,
  });

  if (!context.ok) {
    return <TenantAccessUnavailable />;
  }

  if (!context.data.activeModuleSlugs.includes("finance")) {
    return <ModuleDisabledState />;
  }

  const roleTemplateSlug = context.data.membership.roleTemplateSlug;
  const tenantId = context.data.tenant.id;

  if (roleTemplateSlug === "student") {
    return <StudentFees tenantId={tenantId} tenantSlug={tenantSlug} />;
  }

  if (roleTemplateSlug === "parent_guardian") {
    return <ParentFees tenantId={tenantId} tenantSlug={tenantSlug} />;
  }

  return <NotAvailableState />;
}

export default function MyFeesPage({
  params,
}: {
  params: Promise<{ tenantSlug: string }>;
}) {
  return (
    <Suspense fallback={<MyFeesFallback />}>
      <MyFeesPageContent params={params} />
    </Suspense>
  );
}
