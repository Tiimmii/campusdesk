"use client";

import { useRef, useState } from "react";

import { AdminRowActions } from "@/components/admin/admin-row-actions";
import {
  AdminTableLoadingOverlay,
  AdminTableScrollArea,
  AdminTableShell,
} from "@/components/admin/admin-table";
import { AdminTableEmptyState } from "@/components/admin/admin-table-empty-state";
import { AdminTablePagination } from "@/components/admin/admin-table-pagination";
import { AdminTableToolbar } from "@/components/admin/admin-table-toolbar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  STUDENT_STATUS_OPTIONS,
  studentStatusLabel,
} from "@/features/records/constants";
import { BALANCE_STATUS_LABELS } from "@/features/finance/finance-constants";
import { formatAmount } from "@/features/finance/format-amount";
import type { BalanceListParams } from "@/features/finance/balance-filters";
import type {
  BalanceListResult,
  StudentBalanceRow,
} from "@/features/finance/balance-list-query";
import type { FinanceCategoryRow } from "@/features/finance/finance-queries";
import { useBalanceList } from "@/features/finance/components/use-balance-list";
import { RecordPaymentDialog } from "@/features/finance/components/record-payment-dialog";
import { PaymentHistoryDialog } from "@/features/finance/components/payment-history-dialog";

const BALANCE_STATUS_BADGE_VARIANT: Record<
  keyof typeof BALANCE_STATUS_LABELS,
  "success" | "default" | "destructive" | "muted"
> = {
  paid: "success",
  partial: "default",
  unpaid: "destructive",
  no_fees: "muted",
};

function BalanceStatusBadge({
  status,
}: {
  status: keyof typeof BALANCE_STATUS_LABELS;
}) {
  return (
    <Badge variant={BALANCE_STATUS_BADGE_VARIANT[status]}>
      {BALANCE_STATUS_LABELS[status]}
    </Badge>
  );
}

export function BalancesWorkspace({
  tenantId,
  tenantSlug,
  academicLevelOptions,
  departmentOptions,
  paymentCategories,
  canRecordPayments,
  canViewPayments,
  canCorrectPayments,
  initialParams,
  initialList,
}: {
  tenantId: string;
  tenantSlug: string;
  academicLevelOptions: { value: string; label: string }[];
  departmentOptions: { value: string; label: string }[];
  paymentCategories: FinanceCategoryRow[];
  canRecordPayments: boolean;
  canViewPayments: boolean;
  canCorrectPayments: boolean;
  initialParams: BalanceListParams;
  initialList: BalanceListResult;
}) {
  const {
    params,
    searchInput,
    list,
    isLoading,
    setSearch,
    setStatus,
    setDepartmentId,
    setAcademicLevelId,
    setBalanceStatus,
    setPage,
    setPageSize,
    reset,
    refetch,
  } = useBalanceList({ tenantId, tenantSlug, initialParams, initialList });

  const [recordPaymentTarget, setRecordPaymentTarget] =
    useState<StudentBalanceRow | null>(null);
  const [paymentHistoryTarget, setPaymentHistoryTarget] =
    useState<StudentBalanceRow | null>(null);

  // Idempotency keys live here, not inside RecordPaymentDialog, because the
  // dialog is conditionally mounted (only while recordPaymentTarget is
  // truthy) and fully unmounts on close — a key stored in the dialog's own
  // state can't survive a close/reopen cycle, which breaks duplicate-submit
  // protection on exactly the retry flow a PAYMENT_OUTCOME_UNKNOWN result
  // recommends (close the dialog, check the balance, reopen to retry).
  const idempotencyKeysRef = useRef<Record<string, string>>({});

  function recordPaymentIdempotencyKey(studentId: string) {
    const existing = idempotencyKeysRef.current[studentId];
    if (existing) return existing;
    const key = crypto.randomUUID();
    idempotencyKeysRef.current[studentId] = key;
    return key;
  }

  function clearRecordPaymentIdempotencyKey(studentId: string) {
    delete idempotencyKeysRef.current[studentId];
  }

  // canCorrectPayments alone must still surface the Actions column and the
  // "Payment history" entry, since Correct Payment is only reachable from
  // inside that dialog - a role granted only finance.payments.correct
  // (no .record, no .read) would otherwise have an authorized action with
  // no way to reach it.
  const hasRowActions =
    canRecordPayments || canViewPayments || canCorrectPayments;
  const canOpenPaymentHistory = canViewPayments || canCorrectPayments;

  return (
    <section className="mx-auto w-full max-w-6xl space-y-6 px-6 py-10 lg:px-8">
      <div className="space-y-2">
        <p className="text-sm font-semibold uppercase tracking-normal text-primary">
          Finance
        </p>
        <h1 className="text-3xl font-semibold tracking-normal">
          Student balances
        </h1>
        <p className="max-w-3xl text-sm leading-6 text-muted-foreground">
          Fees owed per student, derived from active fee structures.
        </p>
      </div>

      <AdminTableToolbar
        actions={
          <>
            <Button
              className="w-full md:w-auto"
              onClick={refetch}
              type="button"
              variant="outline"
            >
              Refresh
            </Button>
            <Button
              className="w-full md:w-auto"
              onClick={reset}
              type="button"
              variant="outline"
            >
              Reset
            </Button>
          </>
        }
        filters={
          <>
            <label className="grid gap-1 text-sm font-medium">
              Status
              <select
                aria-label="Filter by status"
                className="h-10 w-44 rounded-md border border-input bg-background px-3 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring"
                onChange={(event) => setStatus(event.target.value)}
                value={params.status}
              >
                <option value="all">All statuses</option>
                {STUDENT_STATUS_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="grid gap-1 text-sm font-medium">
              Class
              <select
                aria-label="Filter by academic level"
                className="h-10 w-44 rounded-md border border-input bg-background px-3 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring"
                onChange={(event) => setAcademicLevelId(event.target.value)}
                value={params.academicLevelId}
              >
                <option value="all">All classes</option>
                {academicLevelOptions.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="grid gap-1 text-sm font-medium">
              Department
              <select
                aria-label="Filter by department"
                className="h-10 w-44 rounded-md border border-input bg-background px-3 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring"
                onChange={(event) => setDepartmentId(event.target.value)}
                value={params.departmentId}
              >
                <option value="all">All departments</option>
                {departmentOptions.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="grid gap-1 text-sm font-medium">
              Balance status
              <select
                aria-label="Filter by balance status"
                className="h-10 w-44 rounded-md border border-input bg-background px-3 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring"
                onChange={(event) => setBalanceStatus(event.target.value)}
                value={params.balanceStatus}
              >
                <option value="all">All balance statuses</option>
                {(
                  Object.entries(BALANCE_STATUS_LABELS) as Array<
                    [keyof typeof BALANCE_STATUS_LABELS, string]
                  >
                ).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
          </>
        }
        search={
          <label className="grid gap-1 text-sm font-medium">
            Search
            <input
              aria-label="Search students"
              className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm outline-none transition-colors placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring"
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Name or admission number"
              type="search"
              value={searchInput}
            />
          </label>
        }
      />

      <AdminTableShell aria-busy={isLoading} className="relative">
        {isLoading ? (
          <AdminTableLoadingOverlay label="Loading updated balances" />
        ) : null}
        <AdminTableScrollArea minWidthClassName="min-w-[860px]">
          <Table aria-label="Student balances" className="border-collapse">
            <TableHeader>
              <TableRow className="border-t-0">
                <TableHead>Student</TableHead>
                <TableHead>Class</TableHead>
                <TableHead>Department</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Amount due</TableHead>
                <TableHead>Amount paid</TableHead>
                <TableHead>Balance due</TableHead>
                <TableHead>Balance status</TableHead>
                {hasRowActions ? <TableHead>Actions</TableHead> : null}
              </TableRow>
            </TableHeader>
            <TableBody>
              {list.rows.length === 0 ? (
                <AdminTableEmptyState
                  colSpan={hasRowActions ? 9 : 8}
                  description="Adjust the search or filter to find visible student balances."
                  title="No balances found"
                />
              ) : (
                list.rows.map((row) => (
                  <TableRow key={row.studentId}>
                    <TableCell className="font-medium">
                      {row.firstName} {row.lastName}
                      <span className="block text-xs font-normal text-muted-foreground">
                        {row.admissionNumber ?? "Not set"}
                      </span>
                    </TableCell>
                    <TableCell>{row.academicLevelName ?? "Not set"}</TableCell>
                    <TableCell>{row.departmentName ?? "Not set"}</TableCell>
                    <TableCell>
                      <Badge
                        variant={
                          row.status === "archived" ? "muted" : "default"
                        }
                      >
                        {studentStatusLabel(row.status)}
                      </Badge>
                    </TableCell>
                    <TableCell>{formatAmount(row.amountDue)}</TableCell>
                    <TableCell>{formatAmount(row.amountPaid)}</TableCell>
                    <TableCell>{formatAmount(row.balanceDue)}</TableCell>
                    <TableCell>
                      <BalanceStatusBadge status={row.balanceStatus} />
                    </TableCell>
                    {hasRowActions ? (
                      <TableCell>
                        <AdminRowActions
                          actions={[
                            {
                              label: "Record payment",
                              available: canRecordPayments,
                              element: (
                                <DropdownMenuItem
                                  onSelect={(event) => {
                                    event.preventDefault();
                                    setRecordPaymentTarget(row);
                                  }}
                                >
                                  Record payment
                                </DropdownMenuItem>
                              ),
                            },
                            {
                              label: "Payment history",
                              available: canOpenPaymentHistory,
                              element: (
                                <DropdownMenuItem
                                  onSelect={(event) => {
                                    event.preventDefault();
                                    setPaymentHistoryTarget(row);
                                  }}
                                >
                                  Payment history
                                </DropdownMenuItem>
                              ),
                            },
                          ]}
                          label={`${row.firstName} ${row.lastName} actions`}
                        />
                      </TableCell>
                    ) : null}
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </AdminTableScrollArea>
      </AdminTableShell>

      <AdminTablePagination
        itemLabel="students"
        onPageChange={setPage}
        onPageSizeChange={setPageSize}
        page={params.page}
        pageSize={params.pageSize}
        pageSizeOptions={[10, 50, 100]}
        totalCount={list.totalCount}
        totalPages={list.totalPages}
      />

      {recordPaymentTarget ? (
        <RecordPaymentDialog
          idempotencyKey={recordPaymentIdempotencyKey(
            recordPaymentTarget.studentId,
          )}
          onKeyConsumed={() =>
            clearRecordPaymentIdempotencyKey(recordPaymentTarget.studentId)
          }
          onMutated={() => {
            clearRecordPaymentIdempotencyKey(recordPaymentTarget.studentId);
            refetch();
          }}
          onOpenChange={(open) => {
            if (!open) setRecordPaymentTarget(null);
          }}
          open={Boolean(recordPaymentTarget)}
          paymentCategories={paymentCategories}
          student={recordPaymentTarget}
          tenantId={tenantId}
          tenantSlug={tenantSlug}
        />
      ) : null}

      {paymentHistoryTarget ? (
        <PaymentHistoryDialog
          canCorrectPayments={canCorrectPayments}
          onMutated={refetch}
          onOpenChange={(open) => {
            if (!open) setPaymentHistoryTarget(null);
          }}
          open={Boolean(paymentHistoryTarget)}
          student={paymentHistoryTarget}
          tenantId={tenantId}
          tenantSlug={tenantSlug}
        />
      ) : null}
    </section>
  );
}
