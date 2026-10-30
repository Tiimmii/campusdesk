"use server";

import { revalidatePath } from "next/cache";

import { fail, ok, type ActionResult } from "@/lib/errors/action-result";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { authorizeMembershipAssignment } from "@/features/records/staff-actions";
import { listAssignableRoleTemplates } from "@/features/records/staff-queries";
import type { StaffRecordActionState } from "@/features/records/staff-action-states";
import {
  bulkImportRowEditSchema,
  previewStaffBulkImportSchema,
  staffBulkImportJobActionSchema,
} from "@/features/records/staff-import-schemas";
import {
  cancelStaffBulkImportRun,
  parseRows,
  triggerStaffBulkImport,
  validateStaffImportRow,
  type ParsedRow,
  type RowResult,
  type StaffImportPreviewRow,
} from "@/lib/inngest/functions/staff-bulk-import";

function mapCreateJobError(message: string): StaffRecordActionState {
  if (message.includes("STAFF_BULK_IMPORT_FORBIDDEN")) {
    return fail(
      "FORBIDDEN",
      "You do not have access to import staff members for this tenant.",
    );
  }

  if (
    message.includes("STAFF_BULK_IMPORT_TENANT_NOT_FOUND") ||
    message.includes("STAFF_BULK_IMPORT_TENANT_SUSPENDED") ||
    message.includes("STAFF_BULK_IMPORT_TENANT_NOT_ACTIVE")
  ) {
    return fail("NOT_FOUND", "This tenant is not available.");
  }

  return fail(
    "INVITATION_OPERATION_FAILED",
    "The import could not be started. Try again.",
  );
}

function mapJobActionError(message: string): StaffRecordActionState {
  if (message.includes("STAFF_BULK_IMPORT_FORBIDDEN")) {
    return fail(
      "FORBIDDEN",
      "You do not have access to manage staff imports for this tenant.",
    );
  }

  if (message.includes("STAFF_BULK_IMPORT_NOT_FOUND")) {
    return fail("NOT_FOUND", "This import job is not available.");
  }

  if (message.includes("STAFF_BULK_IMPORT_NOT_CANCELLABLE")) {
    return fail(
      "CONFLICT",
      "This import has already finished and cannot be cancelled.",
    );
  }

  if (message.includes("STAFF_BULK_IMPORT_NOT_RETRYABLE")) {
    return fail(
      "CONFLICT",
      "This import is still running and cannot be retried yet.",
    );
  }

  if (message.includes("STAFF_BULK_IMPORT_NOTHING_TO_RETRY")) {
    return fail(
      "VALIDATION_FAILED",
      "This import has no failed rows to retry.",
    );
  }

  return fail("INTERNAL_ERROR", "The request could not be completed.");
}

async function downloadAndParse(filePath: string, fileName: string) {
  const supabase = await createServerSupabaseClient();
  const { data: fileData, error: downloadError } = await supabase.storage
    .from("staff-imports")
    .download(filePath);

  if (downloadError || !fileData) {
    return fail(
      "INTERNAL_ERROR",
      "The uploaded file could not be read. Upload it again and retry.",
    );
  }

  const buffer = Buffer.from(await fileData.arrayBuffer());
  const roleOptions = await listAssignableRoleTemplates();

  try {
    const { allRows } = await parseRows(buffer, fileName, roleOptions);
    return ok({ allRows, totalRows: allRows.length });
  } catch (error) {
    const reason =
      error instanceof Error ? error.message : "STAFF_BULK_IMPORT_PARSE_FAILED";
    if (reason.includes("STAFF_BULK_IMPORT_MISSING_COLUMNS")) {
      return fail(
        "VALIDATION_FAILED",
        reason.replace(
          "STAFF_BULK_IMPORT_MISSING_COLUMNS:",
          "The workbook is missing required columns:",
        ),
      );
    }
    if (reason.includes("STAFF_BULK_IMPORT_TOO_MANY_ROWS")) {
      return fail(
        "VALIDATION_FAILED",
        "The workbook has too many rows. Split it into smaller files and retry.",
      );
    }
    return fail(
      "INTERNAL_ERROR",
      "The workbook could not be read. Export it again as a standard .xlsx or .csv file and retry.",
    );
  }
}

// Downloads and parses the just-uploaded file without creating anything -
// the preview dialog shows every row (valid or not) so the user can review
// or hand-correct data before any job/records are created.
export async function previewStaffBulkImport(input: {
  tenantId: string;
  tenantSlug: string;
  filePath: string;
  fileName: string;
}): Promise<
  ActionResult<{ allRows: StaffImportPreviewRow[]; totalRows: number }>
> {
  const parsed = previewStaffBulkImportSchema.safeParse(input);
  if (!parsed.success) {
    return fail("VALIDATION_FAILED", "Upload a valid file first.");
  }

  const permission = await authorizeMembershipAssignment(parsed.data.tenantId);
  if (!permission.ok) {
    return permission;
  }

  return downloadAndParse(parsed.data.filePath, parsed.data.fileName);
}

// Re-validates the (possibly hand-edited) rows the user confirmed in the
// preview dialog, then creates the job and triggers the worker with those
// exact rows - re-validating here, not trusting the client-supplied status,
// is what keeps this authoritative.
export async function confirmStaffBulkImport(input: {
  tenantId: string;
  tenantSlug: string;
  filePath: string;
  fileName: string;
  rows: {
    rowNumber: number;
    email: string;
    displayName: string;
    roleText: string;
  }[];
}): Promise<ActionResult<{ id: string }>> {
  const parsed = bulkImportRowEditSchema.safeParse(input);
  if (!parsed.success) {
    return fail("VALIDATION_FAILED", "Check the rows you are importing.");
  }

  const permission = await authorizeMembershipAssignment(parsed.data.tenantId);
  if (!permission.ok) {
    return permission;
  }

  const roleOptions = await listAssignableRoleTemplates();
  const seenEmails = new Set<string>();
  const rows: ParsedRow[] = [];
  const results: RowResult[] = [];

  for (const raw of parsed.data.rows) {
    const { parsed: validRow, row: previewRow } = validateStaffImportRow(raw, {
      roleOptions,
      seenEmails,
    });
    if (validRow) {
      rows.push(validRow);
    } else {
      results.push({
        rowNumber: previewRow.rowNumber,
        email: previewRow.email || null,
        outcome:
          previewRow.status === "duplicate_in_file"
            ? "skipped_duplicate_in_file"
            : "failed",
        reason:
          previewRow.status === "duplicate_in_file"
            ? undefined
            : previewRow.reason,
      });
    }
  }

  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc("create_staff_bulk_import_job", {
    p_tenant_id: parsed.data.tenantId,
    p_tenant_slug: parsed.data.tenantSlug,
    p_file_path: parsed.data.filePath,
    p_file_name: parsed.data.fileName,
    p_total_rows: rows.length + results.length,
  });

  if (error) {
    return mapCreateJobError(error.message);
  }

  const row = Array.isArray(data) ? data[0] : data;
  const importId = row?.id as string | undefined;

  if (!importId) {
    return fail("INTERNAL_ERROR", "The import could not be started.");
  }

  await triggerStaffBulkImport({
    importId,
    tenantId: parsed.data.tenantId,
    tenantSlug: parsed.data.tenantSlug,
    actorProfileId: permission.data.actor.profileId,
    filePath: parsed.data.filePath,
    fileName: parsed.data.fileName,
    overrideRows: rows,
    overrideResults: results,
  });

  revalidatePath(`/${parsed.data.tenantSlug}/records/staff`);

  return ok(
    { id: importId },
    "Import started. Results will appear here once processing completes.",
  );
}

export async function cancelStaffBulkImport(
  _previousState: StaffRecordActionState,
  formData: FormData,
): Promise<StaffRecordActionState> {
  const parsed = staffBulkImportJobActionSchema.safeParse({
    tenantId: formData.get("tenantId"),
    tenantSlug: formData.get("tenantSlug"),
    importId: formData.get("importId"),
  });

  if (!parsed.success) {
    return fail("VALIDATION_FAILED", "Choose a valid import job.");
  }

  const permission = await authorizeMembershipAssignment(parsed.data.tenantId);
  if (!permission.ok) {
    return permission;
  }

  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc("cancel_staff_bulk_import_job", {
    p_tenant_id: parsed.data.tenantId,
    p_tenant_slug: parsed.data.tenantSlug,
    p_import_id: parsed.data.importId,
  });

  if (error) {
    return mapJobActionError(error.message);
  }

  const row = Array.isArray(data) ? data[0] : data;
  const importId = row?.id as string | undefined;
  if (!importId) {
    return fail("INTERNAL_ERROR", "The import could not be cancelled.");
  }

  // Best-effort - Inngest's cancelOn only stops a run that is still
  // in-flight when the signal arrives. The job row is already marked
  // cancelled above regardless of whether this reaches an active run.
  await cancelStaffBulkImportRun(importId, parsed.data.tenantId);

  revalidatePath(`/${parsed.data.tenantSlug}/records/staff`);

  return ok({ id: importId }, "Import cancelled.");
}

// Downloads the ORIGINAL file again and returns only the rows the job
// already recorded as failed, for the same edit dialog used at initial
// import - a pure read, no RPC mutation, so closing the dialog without
// confirming leaves the job untouched.
export async function previewStaffBulkImportRetry(input: {
  tenantId: string;
  tenantSlug: string;
  filePath: string;
  fileName: string;
  rowNumbers: number[];
}): Promise<
  ActionResult<{ allRows: StaffImportPreviewRow[]; totalRows: number }>
> {
  const permission = await authorizeMembershipAssignment(input.tenantId);
  if (!permission.ok) {
    return permission;
  }

  const result = await downloadAndParse(input.filePath, input.fileName);
  if (!result.ok) {
    return result;
  }

  const rowNumberSet = new Set(input.rowNumbers);
  const allRows = result.data.allRows.filter((row) =>
    rowNumberSet.has(row.rowNumber),
  );

  return ok({ allRows, totalRows: allRows.length });
}

// Actually flips the job to 'queued' (via retry_staff_bulk_import_job,
// which also re-derives the authoritative failed-row set and writes the
// audit event) and triggers the worker with the edited rows, merged into
// the same job on completion.
export async function confirmStaffBulkImportRetry(input: {
  tenantId: string;
  tenantSlug: string;
  importId: string;
  rows: {
    rowNumber: number;
    email: string;
    displayName: string;
    roleText: string;
  }[];
}): Promise<ActionResult<{ id: string }>> {
  const parsed = staffBulkImportJobActionSchema.safeParse({
    tenantId: input.tenantId,
    tenantSlug: input.tenantSlug,
    importId: input.importId,
  });
  if (!parsed.success) {
    return fail("VALIDATION_FAILED", "Choose a valid import job.");
  }

  const permission = await authorizeMembershipAssignment(parsed.data.tenantId);
  if (!permission.ok) {
    return permission;
  }

  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc("retry_staff_bulk_import_job", {
    p_tenant_id: parsed.data.tenantId,
    p_tenant_slug: parsed.data.tenantSlug,
    p_import_id: parsed.data.importId,
  });

  if (error) {
    return mapJobActionError(error.message);
  }

  const row = Array.isArray(data) ? data[0] : data;
  const importId = row?.id as string | undefined;
  const filePath = row?.file_path as string | undefined;
  const fileName = row?.file_name as string | undefined;
  const retryRowNumbers = row?.retry_row_numbers as number[] | undefined;

  if (!importId || !filePath || !fileName || !retryRowNumbers?.length) {
    return fail("INTERNAL_ERROR", "The import could not be retried.");
  }

  const roleOptions = await listAssignableRoleTemplates();
  const seenEmails = new Set<string>();
  const rows: ParsedRow[] = [];
  const results: RowResult[] = [];

  for (const raw of input.rows) {
    const { parsed: validRow, row: previewRow } = validateStaffImportRow(raw, {
      roleOptions,
      seenEmails,
    });
    if (validRow) {
      rows.push(validRow);
    } else {
      results.push({
        rowNumber: previewRow.rowNumber,
        email: previewRow.email || null,
        outcome:
          previewRow.status === "duplicate_in_file"
            ? "skipped_duplicate_in_file"
            : "failed",
        reason:
          previewRow.status === "duplicate_in_file"
            ? undefined
            : previewRow.reason,
      });
    }
  }

  await triggerStaffBulkImport({
    importId,
    tenantId: parsed.data.tenantId,
    tenantSlug: parsed.data.tenantSlug,
    actorProfileId: permission.data.actor.profileId,
    filePath,
    fileName,
    overrideRows: rows,
    overrideResults: results,
    isRetry: true,
  });

  revalidatePath(`/${parsed.data.tenantSlug}/records/staff`);

  return ok(
    { id: importId },
    `Retrying ${retryRowNumbers.length} failed row${retryRowNumbers.length === 1 ? "" : "s"}.`,
  );
}
