"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { downloadBase64File } from "@/lib/utils";
import { createBrowserSupabaseClient } from "@/lib/supabase/client";
import { downloadStudentImportTemplate } from "@/features/records/bulk-import-template-actions";
import type { StudentAccountRequirement } from "@/features/records/student-account-policy";
import {
  confirmStudentBulkImport,
  previewStudentBulkImport,
} from "@/features/records/student-import-actions";
import {
  StudentBulkImportPreviewDialog,
  type EditableStudentPreviewRow,
} from "@/features/records/components/student-bulk-import-preview-dialog";
import { useBulkImportProgressToast } from "@/features/records/use-bulk-import-progress-toast";

const ALLOWED_TYPES = [
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.ms-excel",
  "text/csv",
];
const MAX_SIZE_BYTES = 5_242_880;

export function StudentBulkImportForm({
  tenantId,
  tenantSlug,
  academicLevelOptions,
  departmentOptions,
  studentAccountRequirement,
}: {
  tenantId: string;
  tenantSlug: string;
  academicLevelOptions: string[];
  departmentOptions: string[];
  studentAccountRequirement: StudentAccountRequirement;
}) {
  const [filePath, setFilePath] = useState("");
  const [fileName, setFileName] = useState("");
  const [isUploading, setIsUploading] = useState(false);
  const [isPreviewing, setIsPreviewing] = useState(false);
  const [isDownloadingTemplate, setIsDownloadingTemplate] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [previewRows, setPreviewRows] = useState<EditableStudentPreviewRow[]>(
    [],
  );
  const [isConfirming, startConfirm] = useTransition();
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

  async function handleDownloadTemplate() {
    setIsDownloadingTemplate(true);
    try {
      const result = await downloadStudentImportTemplate({ tenantId });
      if (!result.ok) {
        toast.error(result.error.message);
        return;
      }
      downloadBase64File(
        result.data.base64,
        result.data.fileName,
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      );
    } finally {
      setIsDownloadingTemplate(false);
    }
  }

  async function handleFileChange(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;

    setFilePath("");
    setFileName("");

    const isCsv = file.name.toLowerCase().endsWith(".csv");
    if (!ALLOWED_TYPES.includes(file.type) && !isCsv) {
      toast.error("Only .xlsx or .csv files are accepted.");
      event.target.value = "";
      return;
    }

    if (file.size > MAX_SIZE_BYTES) {
      toast.error("File must be under 5 MB.");
      event.target.value = "";
      return;
    }

    setIsUploading(true);
    try {
      const supabase = createBrowserSupabaseClient();
      const ext = isCsv ? "csv" : "xlsx";
      const path = `tenants/${tenantId}/student-imports/${crypto.randomUUID()}.${ext}`;
      const { data, error: uploadFileError } = await supabase.storage
        .from("student-imports")
        .upload(path, file);

      if (uploadFileError || !data) {
        toast.error("Upload failed. Try again.");
        return;
      }

      setFilePath(data.path);
      setFileName(file.name);
    } finally {
      setIsUploading(false);
    }
  }

  async function handlePreview() {
    setIsPreviewing(true);
    try {
      const result = await previewStudentBulkImport({
        tenantId,
        tenantSlug,
        filePath,
        fileName,
      });
      if (!result.ok) {
        toast.error(result.error.message);
        return;
      }
      setPreviewRows(result.data.allRows);
      setPreviewOpen(true);
    } finally {
      setIsPreviewing(false);
    }
  }

  function handleConfirm() {
    startConfirm(async () => {
      const result = await confirmStudentBulkImport({
        tenantId,
        tenantSlug,
        filePath,
        fileName,
        rows: previewRows.map((row) => ({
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
      setPreviewOpen(false);
      setFilePath("");
      setFileName("");
      startProgressToast(result.data.id);
      router.refresh();
    });
  }

  return (
    <div className="space-y-4 rounded-lg border p-4">
      <div className="space-y-1">
        <h3 className="text-sm font-semibold">
          Import students from a spreadsheet
        </h3>
        <p className="text-sm text-muted-foreground">
          Upload an .xlsx or .csv file with <code>firstName</code> and{" "}
          <code>lastName</code> columns. Optional columns include{" "}
          <code>admissionNumber</code>, <code>dateOfBirth</code>,{" "}
          <code>gender</code>, <code>academicLevel</code>,{" "}
          <code>department</code>, <code>requestAccount</code>, and{" "}
          <code>accountEmail</code>. You will review and can edit every row
          before anything is imported.
        </p>
        <Button
          disabled={isDownloadingTemplate}
          onClick={handleDownloadTemplate}
          size="sm"
          type="button"
          variant="outline"
        >
          {isDownloadingTemplate ? (
            <Spinner aria-hidden="true" label="Preparing template" />
          ) : null}
          {isDownloadingTemplate ? "Preparing template" : "Download template"}
        </Button>
      </div>

      <label className="grid gap-1 text-sm font-medium">
        Spreadsheet file
        <input
          accept=".xlsx,.csv"
          className="h-10 rounded-md border border-input bg-background px-3 py-1.5 text-sm outline-none transition-colors file:mr-3 file:rounded file:border-0 file:bg-muted file:px-2 file:py-1 file:text-sm"
          onChange={handleFileChange}
          type="file"
        />
      </label>

      {fileName ? (
        <p className="text-sm text-muted-foreground">
          Ready to preview: <span className="font-medium">{fileName}</span>
        </p>
      ) : null}

      <Button
        disabled={!filePath || isUploading || isPreviewing}
        onClick={handlePreview}
        type="button"
      >
        {isPreviewing ? (
          <Spinner aria-hidden="true" label="Loading preview" />
        ) : null}
        {isUploading
          ? "Uploading"
          : isPreviewing
            ? "Loading preview"
            : "Preview import"}
      </Button>

      <StudentBulkImportPreviewDialog
        academicLevelOptions={academicLevelOptions}
        confirmLabel="Confirm import"
        confirming={isConfirming}
        departmentOptions={departmentOptions}
        onConfirm={handleConfirm}
        onOpenChange={setPreviewOpen}
        onRowsChange={setPreviewRows}
        open={previewOpen}
        rows={previewRows}
        studentAccountRequirement={studentAccountRequirement}
        title={`Review ${fileName || "spreadsheet"} before importing`}
      />
    </div>
  );
}
