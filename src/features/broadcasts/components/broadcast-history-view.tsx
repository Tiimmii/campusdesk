"use client";

import { useState } from "react";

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
import type { BroadcastHistoryResult } from "@/features/broadcasts/history-query";
import { useBroadcastHistory } from "@/features/broadcasts/components/use-broadcast-history";
import { BroadcastDetailDialog } from "@/features/broadcasts/components/broadcast-detail-dialog";

export const STATUS_LABELS: Record<string, string> = {
  queued: "Queued",
  sending: "Sending",
  sent: "Sent",
  failed: "Failed",
  blocked: "Blocked (insufficient credits)",
  pending_approval: "Pending approval",
};

export function formatDateTime(value: string) {
  return new Intl.DateTimeFormat("en", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(value));
}

export function BroadcastHistoryView({
  tenantId,
  initialResult,
}: {
  tenantId: string;
  initialResult: BroadcastHistoryResult;
}) {
  const { result, isLoading, setPage } = useBroadcastHistory({
    tenantId,
    initialResult,
  });
  const [selectedBroadcastId, setSelectedBroadcastId] = useState<string | null>(
    null,
  );

  return (
    <div className="space-y-4">
      <AdminTableShell aria-busy={isLoading} className="relative">
        <AdminTableScrollArea minWidthClassName="min-w-[800px]">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Subject</TableHead>
                <TableHead>Audience</TableHead>
                <TableHead>Sent by</TableHead>
                <TableHead>Recipients</TableHead>
                <TableHead>Credits</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Date</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {result.rows.length === 0 ? (
                <AdminTableEmptyState
                  colSpan={7}
                  description="Broadcasts you send will show up here."
                  title="No broadcasts sent yet"
                />
              ) : (
                result.rows.map((row) => (
                  <TableRow
                    className="cursor-pointer"
                    key={row.id}
                    onClick={() => setSelectedBroadcastId(row.id)}
                  >
                    <TableCell className="font-medium text-primary underline-offset-2 hover:underline">
                      {row.subject}
                    </TableCell>
                    <TableCell className="text-muted-foreground">
                      {row.audienceLabel}
                    </TableCell>
                    <TableCell className="text-muted-foreground">
                      {row.sentByDisplayName ?? "—"}
                    </TableCell>
                    <TableCell className="tabular-nums">
                      {row.recipientCount.toLocaleString()}
                    </TableCell>
                    <TableCell className="tabular-nums">
                      {row.creditsSpent.toLocaleString()}
                    </TableCell>
                    <TableCell className="text-muted-foreground">
                      {STATUS_LABELS[row.status] ?? row.status}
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
        itemLabel="broadcasts"
        onPageChange={setPage}
        page={result.page}
        pageSize={result.pageSize}
        totalCount={result.totalCount}
        totalPages={result.totalPages}
      />

      <BroadcastDetailDialog
        broadcastId={selectedBroadcastId}
        onOpenChange={(open) => {
          if (!open) setSelectedBroadcastId(null);
        }}
      />
    </div>
  );
}
