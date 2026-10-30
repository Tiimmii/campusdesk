import "server-only";

import { createServerSupabaseClient } from "@/lib/supabase/server";

export type StudentBulkImportRowResult = {
  rowNumber: number;
  admissionNumber: string | null;
  displayName?: string;
  accountEmail?: string;
  outcome:
    | "created"
    | "created_with_account"
    | "created_account_failed"
    | "created_account_rejected"
    | "skipped_duplicate_in_file"
    | "skipped_existing_admission_number"
    | "failed";
  reason?: string;
};

export type StudentBulkImportRow = {
  id: string;
  filePath: string;
  fileName: string;
  status: "queued" | "processing" | "completed" | "failed" | "cancelled";
  totalRows: number;
  createdCount: number;
  accountsCreatedCount: number;
  skippedCount: number;
  failedCount: number;
  rowResults: StudentBulkImportRowResult[];
  createdAt: string;
  completedAt: string | null;
};

export async function listStudentBulkImports(
  tenantId: string,
): Promise<StudentBulkImportRow[]> {
  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase
    .from("student_bulk_imports")
    .select(
      "id, file_path, file_name, status, total_rows, created_count, accounts_created_count, skipped_count, failed_count, row_results, created_at, completed_at",
    )
    .eq("tenant_id", tenantId)
    .order("created_at", { ascending: false })
    .limit(10);

  if (error) {
    throw new Error("STUDENT_BULK_IMPORT_LIST_FAILED");
  }

  return (data ?? []).map((row) => ({
    id: row.id as string,
    filePath: row.file_path as string,
    fileName: row.file_name as string,
    status: row.status as StudentBulkImportRow["status"],
    totalRows: row.total_rows as number,
    createdCount: row.created_count as number,
    accountsCreatedCount: row.accounts_created_count as number,
    skippedCount: row.skipped_count as number,
    failedCount: row.failed_count as number,
    rowResults: (row.row_results ?? []) as StudentBulkImportRowResult[],
    createdAt: row.created_at as string,
    completedAt: row.completed_at as string | null,
  }));
}
