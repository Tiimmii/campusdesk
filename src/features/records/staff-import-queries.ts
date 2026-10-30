import "server-only";

import { createServerSupabaseClient } from "@/lib/supabase/server";

export type StaffBulkImportRowResult = {
  rowNumber: number;
  email: string | null;
  displayName?: string;
  outcome:
    | "invited"
    | "skipped_duplicate_in_file"
    | "skipped_existing_member"
    | "failed";
  reason?: string;
};

export type StaffBulkImportRow = {
  id: string;
  filePath: string;
  fileName: string;
  status: "queued" | "processing" | "completed" | "failed" | "cancelled";
  totalRows: number;
  invitedCount: number;
  skippedCount: number;
  failedCount: number;
  rowResults: StaffBulkImportRowResult[];
  createdAt: string;
  completedAt: string | null;
};

export async function listStaffBulkImports(
  tenantId: string,
): Promise<StaffBulkImportRow[]> {
  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase
    .from("staff_bulk_imports")
    .select(
      "id, file_path, file_name, status, total_rows, invited_count, skipped_count, failed_count, row_results, created_at, completed_at",
    )
    .eq("tenant_id", tenantId)
    .order("created_at", { ascending: false })
    .limit(10);

  if (error) {
    throw new Error("STAFF_BULK_IMPORT_LIST_FAILED");
  }

  return (data ?? []).map((row) => ({
    id: row.id as string,
    filePath: row.file_path as string,
    fileName: row.file_name as string,
    status: row.status as StaffBulkImportRow["status"],
    totalRows: row.total_rows as number,
    invitedCount: row.invited_count as number,
    skippedCount: row.skipped_count as number,
    failedCount: row.failed_count as number,
    rowResults: (row.row_results ?? []) as StaffBulkImportRowResult[],
    createdAt: row.created_at as string,
    completedAt: row.completed_at as string | null,
  }));
}
