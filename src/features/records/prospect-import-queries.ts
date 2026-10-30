import "server-only";

import { createServerSupabaseClient } from "@/lib/supabase/server";

export type ProspectBulkImportRowResult = {
  rowNumber: number;
  displayName?: string;
  email?: string;
  outcome: "created" | "skipped_duplicate_in_file" | "failed";
  reason?: string;
};

export type ProspectBulkImportRow = {
  id: string;
  filePath: string;
  fileName: string;
  status: "queued" | "processing" | "completed" | "failed" | "cancelled";
  totalRows: number;
  createdCount: number;
  skippedCount: number;
  failedCount: number;
  rowResults: ProspectBulkImportRowResult[];
  createdAt: string;
  completedAt: string | null;
};

export async function listProspectBulkImports(
  tenantId: string,
): Promise<ProspectBulkImportRow[]> {
  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase
    .from("prospect_bulk_imports")
    .select(
      "id, file_path, file_name, status, total_rows, created_count, skipped_count, failed_count, row_results, created_at, completed_at",
    )
    .eq("tenant_id", tenantId)
    .order("created_at", { ascending: false })
    .limit(10);

  if (error) {
    throw new Error("PROSPECT_BULK_IMPORT_LIST_FAILED");
  }

  return (data ?? []).map((row) => ({
    id: row.id as string,
    filePath: row.file_path as string,
    fileName: row.file_name as string,
    status: row.status as ProspectBulkImportRow["status"],
    totalRows: row.total_rows as number,
    createdCount: row.created_count as number,
    skippedCount: row.skipped_count as number,
    failedCount: row.failed_count as number,
    rowResults: (row.row_results ?? []) as ProspectBulkImportRowResult[],
    createdAt: row.created_at as string,
    completedAt: row.completed_at as string | null,
  }));
}
