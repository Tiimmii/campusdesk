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
  StudentBulkImportPreviewDialog,
  type EditableStudentPreviewRow,
} from "@/features/records/components/student-bulk-import-preview-dialog";
import { initialStudentRecordActionState } from "@/features/records/action-states";
import type { StudentAccountRequirement } from "@/features/records/student-account-policy";
import {
  cancelStudentBulkImport,
  confirmStudentBulkImportRetry,
  previewStudentBulkImportRetry,
} from "@/features/records/student-import-actions";
import type { StudentBulkImportRow } from "@/features/records/student-import-queries";
import { useBulkImportProgressToast } from "@/features/records/use-bulk-import-progress-toast";

const OUTCOME_META: Record<string, BulkImportOutcomeMeta> = {
  created: { label: "Created", tone: "success" },
  created_with_account: { label: "Created + account", tone: "success" },
  created_account_failed: {
    label: "Created, account failed",
    tone: "destructive",
  },
  created_account_rejected: {
    label: "Created, account rejected",
    tone: "secondary",
  },
  skipped_duplicate_in_file: { label: "Duplicate in file", tone: "secondary" },
  skipped_existing_admission_number: {
    label: "Already exists",
    tone: "secondary",
  },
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
    cancelStudentBulkImport,
    initialStudentRecordActionState,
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

export function StudentBulkImportJobCard({
  tenantId,
  tenantSlug,
  job,
  academicLevelOptions,
  departmentOptions,
  studentAccountRequirement,
}: {
  tenantId: string;
  tenantSlug: string;
  job: StudentBulkImportRow;
  academicLevelOptions: string[];
  departmentOptions: string[];
  studentAccountRequirement: StudentAccountRequirement;
}) {
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [isLoadingRetry, setIsLoadingRetry] = useState(false);
  const [retryOpen, setRetryOpen] = useState(false);
  const [retryRows, setRetryRows] = useState<EditableStudentPreviewRow[]>([]);
  const [isConfirmingRetry, startConfirmRetry] = useTransition();
  const router = useRouter();
  const startProgressToast = useBulkImportProgressToast<{
    status: "queued" | "processing" | "completed" | "failed" | "cancelled";
    rows_processed: number;
    total_rows: number;
    created_count: number;
    accounts_created_count: number;
    skipped_count: number;
    failed_count: number;
  }>({
    table: "student_bulk_imports",
    label: "student",
    buildSuccessMessage: (row) =>
      `Student import complete — ${row.created_count} created (${row.accounts_created_count} with an account), ${row.skipped_count} skipped, ${row.failed_count} failed.`,
  });

  const isActive = job.status === "queued" || job.status === "processing";
  const isTerminal = job.status === "completed" || job.status === "failed";
  const rows = job.rowResults.map((row) => ({
    rowNumber: row.rowNumber,
    identifier: row.admissionNumber,
    secondaryIdentifier:
      [row.displayName, row.accountEmail].filter(Boolean).join(" · ") || null,
    outcome: row.outcome,
    reason: row.reason,
  }));

  async function handleOpenRetry() {
    setIsLoadingRetry(true);
    try {
      const failedRowNumbers = job.rowResults
        .filter((row) => row.outcome === "failed")
        .map((row) => row.rowNumber);
      const result = await previewStudentBulkImportRetry({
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
      const result = await confirmStudentBulkImportRetry({
        tenantId,
        tenantSlug,
        importId: job.id,
        rows: retryRows.map((row) => ({
          rowNumber: row.rowNumber,
          firstName: row.firstName,
          lastName: row.lastName,
          admissionNumber: row.admissionNumber,
          dateOfBirth: row.dateOfBirth,
          gender: row.gender,
          academicLevelText: row.academicLevelText,
          departmentText: row.departmentText,
          requestAccount: row.requestAccount,
          accountEmail: row.accountEmail,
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
          <Badge variant="success">{job.createdCount} created</Badge>
          <Badge variant="success">
            {job.accountsCreatedCount} with account
          </Badge>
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
          identifierLabel="Admission number"
          outcomeMeta={OUTCOME_META}
          rows={rows}
          secondaryIdentifierLabel="Name / account email"
        />
      ) : null}

      <StudentBulkImportPreviewDialog
        academicLevelOptions={academicLevelOptions}
        confirmLabel="Confirm retry"
        confirming={isConfirmingRetry}
        departmentOptions={departmentOptions}
        onConfirm={handleConfirmRetry}
        onOpenChange={setRetryOpen}
        onRowsChange={setRetryRows}
        open={retryOpen}
        rows={retryRows}
        studentAccountRequirement={studentAccountRequirement}
        title={`Review failed rows from ${job.fileName}`}
      />
    </li>
  );
}
