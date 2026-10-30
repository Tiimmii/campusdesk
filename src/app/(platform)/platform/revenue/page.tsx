import { Suspense } from "react";
import { connection } from "next/server";

import { requireResolvedProfile } from "@/lib/auth/guards";
import { isPlatformMembership } from "@/lib/authorization/roles";
import { formatAmount } from "@/features/finance/format-amount";
import {
  getPlatformRevenueSummary,
  listPlatformRevenueByTenant,
} from "@/features/tenants/platform-queries";
import { PlatformRevenueDateFilter } from "@/features/tenants/components/platform-revenue-date-filter";
import { PlatformRevenuePaymentsDialog } from "@/features/tenants/components/platform-revenue-payments-dialog";
import PlatformContentLoading from "../loading";

const BASE_PATH = "/platform/revenue";

// Platform platform revenue visibility (s15-support, scoped directly from a
// live conversation, 2026-09-03 - no Epic/FR number, see the story file's
// own header). Gating mirrors /platform/analytics exactly (requireResolvedProfile,
// the same isPlatformMembership check, the same two denial states) -
// Task 3.1's own instruction, not reinvented here. Server-rendered (not
// client-fetched like /platform/audits) because this is a filtered dashboard
// summary, not a paginated/searchable table - matches /platform/analytics's
// own shape, which this story was explicitly told to mirror.
async function PlatformRevenue({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await connection();

  const actor = await requireResolvedProfile(BASE_PATH);

  if (actor.status !== "resolved") {
    return (
      <section className="mx-auto flex min-h-[60vh] w-full max-w-xl flex-col justify-center gap-4 px-6 py-16">
        <p className="text-sm font-medium uppercase tracking-[0.2em] text-muted-foreground">
          Access pending
        </p>
        <h1 className="text-3xl font-semibold tracking-normal">
          Profile access is not ready.
        </h1>
        <p className="text-sm leading-6 text-muted-foreground">
          Your account is authenticated, but a platform profile has not been
          activated. Contact support if you expected access.
        </p>
      </section>
    );
  }

  const isPlatformActor = actor.memberships.some(
    isPlatformMembership,
  );

  if (!isPlatformActor) {
    return (
      <section className="mx-auto flex min-h-[60vh] w-full max-w-xl flex-col justify-center gap-4 px-6 py-16">
        <p className="text-sm font-medium uppercase tracking-[0.2em] text-muted-foreground">
          Access unavailable
        </p>
        <h1 className="text-3xl font-semibold tracking-normal">
          Platform access is not ready.
        </h1>
        <p className="text-sm leading-6 text-muted-foreground">
          Your account is authenticated, but this workspace is not available for
          your profile.
        </p>
      </section>
    );
  }

  const resolvedSearchParams = await searchParams;
  const dateFromParam = resolvedSearchParams.dateFrom;
  const dateToParam = resolvedSearchParams.dateTo;
  const dateFrom =
    (Array.isArray(dateFromParam) ? dateFromParam[0] : dateFromParam) ?? "";
  const dateTo =
    (Array.isArray(dateToParam) ? dateToParam[0] : dateToParam) ?? "";

  const [summary, byTenant] = await Promise.all([
    getPlatformRevenueSummary(dateFrom || null, dateTo || null),
    listPlatformRevenueByTenant(dateFrom || null, dateTo || null),
  ]);

  return (
    <section className="mx-auto w-full max-w-5xl space-y-8 px-6 py-10 lg:px-8">
      <div className="space-y-2">
        <p className="text-sm font-semibold uppercase tracking-normal text-primary">
          Platform revenue
        </p>
        <h1 className="text-3xl font-semibold tracking-normal">Revenue</h1>
        <p className="max-w-2xl text-sm leading-6 text-muted-foreground">
          Commission and service-fee revenue CampusDesk has earned across every
          school, netted for any refunds or corrections. Manual (non-online)
          payments are excluded — they generate no revenue for CampusDesk.
        </p>
      </div>

      <PlatformRevenueDateFilter
        basePath={BASE_PATH}
        initialDateFrom={dateFrom}
        initialDateTo={dateTo}
      />

      {summary ? (
        <div className="grid gap-4 sm:grid-cols-3">
          <div className="space-y-1 rounded-lg border bg-card p-5">
            <p className="text-sm text-muted-foreground">Net commission</p>
            <p className="text-2xl font-semibold tracking-normal">
              {formatAmount(summary.netCommissionAmount)}
            </p>
          </div>
          <div className="space-y-1 rounded-lg border bg-card p-5">
            <p className="text-sm text-muted-foreground">Net service fees</p>
            <p className="text-2xl font-semibold tracking-normal">
              {formatAmount(summary.netServiceFeeAmount)}
            </p>
          </div>
          <div className="space-y-1 rounded-lg border bg-card p-5">
            <p className="text-sm text-muted-foreground">Online payments</p>
            <p className="text-2xl font-semibold tracking-normal">
              {summary.paymentCount}
            </p>
          </div>
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">
          Revenue data isn&rsquo;t available right now.
        </p>
      )}

      <div className="space-y-3">
        <h2 className="text-lg font-semibold">By school</h2>
        {byTenant.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No online payments in this range yet.
          </p>
        ) : (
          <div className="overflow-x-auto rounded-lg border">
            <table className="w-full text-sm">
              <thead className="bg-muted/50 text-left text-xs font-medium uppercase tracking-normal text-muted-foreground">
                <tr>
                  <th className="px-4 py-2">School</th>
                  <th className="px-4 py-2">Net commission</th>
                  <th className="px-4 py-2">Net service fees</th>
                  <th className="px-4 py-2">Payments</th>
                  <th className="px-4 py-2">
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {byTenant.map((row) => (
                  <tr className="border-t" key={row.tenantId}>
                    <td className="px-4 py-2">{row.tenantDisplayName}</td>
                    <td className="px-4 py-2">
                      {formatAmount(row.netCommissionAmount)}
                    </td>
                    <td className="px-4 py-2">
                      {formatAmount(row.netServiceFeeAmount)}
                    </td>
                    <td className="px-4 py-2">{row.paymentCount}</td>
                    <td className="px-4 py-2 text-right">
                      <PlatformRevenuePaymentsDialog
                        dateFrom={dateFrom}
                        dateTo={dateTo}
                        tenantDisplayName={row.tenantDisplayName}
                        tenantId={row.tenantId}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </section>
  );
}

export default function PlatformRevenuePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  return (
    <Suspense fallback={<PlatformContentLoading />}>
      <PlatformRevenue searchParams={searchParams} />
    </Suspense>
  );
}
