"use client";

import {
  useActionState,
  useEffect,
  useRef,
  useState,
  useTransition,
} from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { PendingButton } from "@/components/ui/pending-button";
import { Spinner } from "@/components/ui/spinner";
import {
  BulkImportRowResultsTable,
  type BulkImportOutcomeMeta,
} from "@/features/records/components/bulk-import-row-results-table";
import {
  StaffBulkImportPreviewDialog,
  type EditableStaffPreviewRow,
} from "@/features/records/components/staff-bulk-import-preview-dialog";
import { initialStaffRecordActionState } from "@/features/records/staff-action-states";
import {
  cancelStaffBulkImport,
  confirmStaffBulkImportRetry,
  previewStaffBulkImportRetry,
} from "@/features/records/staff-import-actions";
import type { StaffBulkImportRow } from "@/features/records/staff-import-queries";
import { useBulkImportProgressToast } from "@/features/records/use-bulk-import-progress-toast";

const OUTCOME_META: Record<string, BulkImportOutcomeMeta> = {
  invited: { label: "Invited", tone: "success" },
  skipped_duplicate_in_file: { label: "Duplicate in file", tone: "secondary" },
  skipped_existing_member: { label: "Already a member", tone: "secondary" },
  failed: { label: "Failed", tone: "destructive" },
};

const STATUS_LABEL: Record<string, string> = {
  queued: "Queued",
  processing: "Processing",
  completed: "Completed",
  failed: "Failed",
  cancelled: "Cancelled",
};

function CancelForm({
  tenantId,
  tenantSlug,
  importId,
}: {
  tenantId: string;
  tenantSlug: string;
  importId: string;
}) {
  const [state, formAction] = useActionState(
    cancelStaffBulkImport,
    initialStaffRecordActionState,
  );
  const previousStateRef = useRef(state);
  const router = useRouter();
  useEffect(() => {
    if (state === previousStateRef.current) return;
    previousStateRef.current = state;
    if (state.ok && state.data.id) {
      toast.success(state.message ?? "Import cancelled.");
      router.refresh();
    } else if (!state.ok) {
      toast.error(state.error.message);
    }
  }, [state, router]);

  return (
    <form action={formAction} className="inline-flex">
      <input name="tenantId" type="hidden" value={tenantId} />
      <input name="tenantSlug" type="hidden" value={tenantSlug} />
      <input name="importId" type="hidden" value={importId} />
      <PendingButton
        pendingLabel="Cancelling"
        size="sm"
        type="submit"
        variant="outline"
      >
        Cancel import
      </PendingButton>
    </form>
  );
}

export function StaffBulkImportJobCard({
  tenantId,
  tenantSlug,
  job,
  roleOptions,
}: {
  tenantId: string;
  tenantSlug: string;
  job: StaffBulkImportRow;
  roleOptions: string[];
}) {
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [isLoadingRetry, setIsLoadingRetry] = useState(false);
  const [retryOpen, setRetryOpen] = useState(false);
  const [retryRows, setRetryRows] = useState<EditableStaffPreviewRow[]>([]);
  const [isConfirmingRetry, startConfirmRetry] = useTransition();
  const router = useRouter();
  const startProgressToast = useBulkImportProgressToast<{
    status: "queued" | "processing" | "completed" | "failed" | "cancelled";
    rows_processed: number;
    total_rows: number;
    invited_count: number;
    skipped_count: number;
    failed_count: number;
  }>({
    table: "staff_bulk_imports",
    label: "staff",
    buildSuccessMessage: (row) =>
      `Staff import complete — ${row.invited_count} invited, ${row.skipped_count} skipped, ${row.failed_count} failed.`,
  });

  const isActive = job.status === "queued" || job.status === "processing";
  const isTerminal = job.status === "completed" || job.status === "failed";
  const rows = job.rowResults.map((row) => ({
    rowNumber: row.rowNumber,
    identifier: row.email,
    secondaryIdentifier: row.displayName ?? null,
    outcome: row.outcome,
    reason: row.reason,
  }));

  async function handleOpenRetry() {
    setIsLoadingRetry(true);
    try {
      const failedRowNumbers = job.rowResults
        .filter((row) => row.outcome === "failed")
        .map((row) => row.rowNumber);
      const result = await previewStaffBulkImportRetry({
        tenantId,
        tenantSlug,
        filePath: job.filePath,
        fileName: job.fileName,
        rowNumbers: failedRowNumbers,
      });
      if (!result.ok) {
        toast.error(result.error.message);
        return;
      }
      setRetryRows(result.data.allRows);
      setRetryOpen(true);
    } finally {
      setIsLoadingRetry(false);
    }
  }

  function handleConfirmRetry() {
    startConfirmRetry(async () => {
      const result = await confirmStaffBulkImportRetry({
        tenantId,
        tenantSlug,
        importId: job.id,
        rows: retryRows.map((row) => ({
          rowNumber: row.rowNumber,
          email: row.email,
          displayName: row.displayName,
          roleText: row.roleText,
        })),
      });
      if (!result.ok) {
        toast.error(result.error.message);
        return;
      }
      setRetryOpen(false);
      startProgressToast(result.data.id);
      router.refresh();
    });
  }

  return (
    <li className="space-y-3 rounded-md border p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-medium">{job.fileName}</p>
        <Badge variant={job.status === "failed" ? "destructive" : "outline"}>
          {STATUS_LABEL[job.status] ?? job.status}
        </Badge>
      </div>

      {isTerminal ? (
        <div className="flex flex-wrap gap-2 text-sm">
          <Badge variant="success">{job.invitedCount} invited</Badge>
          <Badge variant="secondary">{job.skippedCount} skipped</Badge>
          {job.failedCount > 0 ? (
            <Badge variant="destructive">{job.failedCount} failed</Badge>
          ) : null}
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">
          {job.status === "processing"
            ? "Processing — this updates automatically."
            : "Queued — waiting to be processed. This updates automatically."}
        </p>
      )}

      <div className="flex flex-wrap items-center gap-2">
        {isActive ? (
          <CancelForm
            importId={job.id}
            tenantId={tenantId}
            tenantSlug={tenantSlug}
          />
        ) : null}
        {isTerminal && job.failedCount > 0 ? (
          <Button
            disabled={isLoadingRetry}
            onClick={handleOpenRetry}
            size="sm"
            type="button"
          >
            {isLoadingRetry ? (
              <Spinner aria-hidden="true" label="Loading" />
            ) : null}
            {isLoadingRetry ? "Loading" : "Retry failed rows"}
          </Button>
        ) : null}
        {rows.length > 0 ? (
          <button
            className="text-sm font-medium underline-offset-4 hover:underline"
            onClick={() => setDetailsOpen((open) => !open)}
            type="button"
          >
            {detailsOpen ? "Hide row details" : "View row details"}
          </button>
        ) : null}
      </div>

      {detailsOpen ? (
        <BulkImportRowResultsTable
          identifierLabel="Email"
          outcomeMeta={OUTCOME_META}
          rows={rows}
          secondaryIdentifierLabel="Display name"
        />
      ) : null}

      <StaffBulkImportPreviewDialog
        confirmLabel="Confirm retry"
        confirming={isConfirmingRetry}
        onConfirm={handleConfirmRetry}
        onOpenChange={setRetryOpen}
        onRowsChange={setRetryRows}
        open={retryOpen}
        roleOptions={roleOptions}
        rows={retryRows}
        title={`Review failed rows from ${job.fileName}`}
      />
    </li>
  );
}
