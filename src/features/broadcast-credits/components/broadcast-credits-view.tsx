"use client";

import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  AdminTableScrollArea,
  AdminTableShell,
} from "@/components/admin/admin-table";
import { AdminTableEmptyState } from "@/components/admin/admin-table-empty-state";
import { AdminTablePagination } from "@/components/admin/admin-table-pagination";
import type { BroadcastCreditLedgerResult } from "@/features/broadcast-credits/queries";
import type { BroadcastCreditLedgerParams } from "@/features/broadcast-credits/filters";
import { useBroadcastCreditLedger } from "@/features/broadcast-credits/components/use-broadcast-credit-ledger";

// Code-review fix: previously topped out at 50 while filters.ts's own
// MAX_PAGE_SIZE is 100, leaving that ceiling unreachable through the UI -
// matches staff-records-table.tsx's own [10, 50, 100] options exactly.
const PAGE_SIZE_OPTIONS = [10, 50, 100];

function formatDateTime(value: string) {
  return new Intl.DateTimeFormat("en", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(value));
}

// This story only ever produces 'grant' rows (Story 10.3/10.5 add 'spend'
// and 'blocked_attempt') - the display must not assume grants are the only
// entry type that will ever exist (AC2), so every row renders its type and
// a signed amount rather than hardcoding grant-only copy/formatting.
const ENTRY_TYPE_LABELS: Record<
  BroadcastCreditLedgerResult["rows"][number]["entryType"],
  string
> = {
  grant: "Grant",
  spend: "Spend",
  blocked_attempt: "Blocked attempt",
  adjustment: "Adjustment",
};

function formatSignedAmount(amount: number) {
  const formatted = Math.abs(amount).toLocaleString();
  if (amount > 0) return `+${formatted}`;
  if (amount < 0) return `-${formatted}`;
  return formatted;
}

const EMAIL_STATUS_LABELS: Record<string, string> = {
  sent: "Delivered",
  failed: "Failed",
  pending: "Sending…",
};

const EMAIL_STATUS_BADGE_VARIANT: Record<
  string,
  "success" | "destructive" | "muted"
> = {
  sent: "success",
  failed: "destructive",
  pending: "muted",
};

export function BroadcastCreditsView({
  tenantId,
  tenantSlug,
  initialParams,
  initialResult,
}: {
  tenantId: string;
  tenantSlug: string;
  initialParams: BroadcastCreditLedgerParams;
  initialResult: BroadcastCreditLedgerResult;
}) {
  const { result, isLoading, setPage, setPageSize } = useBroadcastCreditLedger({
    tenantId,
    tenantSlug,
    initialParams,
    initialResult,
  });

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle className="text-sm font-medium text-muted-foreground">
            Current balance
          </CardTitle>
        </CardHeader>
        <CardContent>
          <p className="text-2xl font-semibold">
            {result.balance.toLocaleString()} credits
          </p>
        </CardContent>
      </Card>

      <AdminTableShell aria-busy={isLoading} className="relative">
        <AdminTableScrollArea minWidthClassName="min-w-[720px]">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Type</TableHead>
                <TableHead>Amount</TableHead>
                <TableHead>Note</TableHead>
                <TableHead>Granted by</TableHead>
                <TableHead>Date</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {result.rows.length === 0 ? (
                <AdminTableEmptyState
                  colSpan={5}
                  description="Ledger entries (grants, spends, and blocked attempts) will appear here once this school has activity."
                  title="No ledger entries yet"
                />
              ) : (
                result.rows.map((row) => (
                  <TableRow key={row.id}>
                    <TableCell>{ENTRY_TYPE_LABELS[row.entryType]}</TableCell>
                    <TableCell className="font-medium tabular-nums">
                      {formatSignedAmount(row.amount)}
                    </TableCell>
                    <TableCell className="text-muted-foreground">
                      <p>{row.note ?? "—"}</p>
                      {row.prospectConfirmation ? (
                        <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs">
                          <span>
                            {row.prospectConfirmation.prospectName}
                            {row.prospectConfirmation.recipientEmail
                              ? ` (${row.prospectConfirmation.recipientEmail})`
                              : ""}
                          </span>
                          <Badge
                            variant={
                              EMAIL_STATUS_BADGE_VARIANT[
                                row.prospectConfirmation.emailStatus
                              ]
                            }
                          >
                            {
                              EMAIL_STATUS_LABELS[
                                row.prospectConfirmation.emailStatus
                              ]
                            }
                          </Badge>
                          {row.prospectConfirmation.emailStatus === "failed" &&
                          row.prospectConfirmation.sendError ? (
                            <span className="text-destructive">
                              {row.prospectConfirmation.sendError}
                            </span>
                          ) : null}
                        </div>
                      ) : null}
                    </TableCell>
                    <TableCell className="text-muted-foreground">
                      {row.grantedByDisplayName ?? "—"}
                    </TableCell>
                    <TableCell className="text-muted-foreground">
                      {formatDateTime(row.createdAt)}
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </AdminTableScrollArea>
      </AdminTableShell>

      <AdminTablePagination
        itemLabel="ledger entries"
        onPageChange={setPage}
        onPageSizeChange={setPageSize}
        page={result.page}
        pageSize={result.pageSize}
        pageSizeOptions={PAGE_SIZE_OPTIONS}
        totalCount={result.totalCount}
        totalPages={result.totalPages}
      />
    </div>
  );
}
