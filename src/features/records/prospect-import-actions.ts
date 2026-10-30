"use server";

import { revalidatePath } from "next/cache";

import { fail, ok, type ActionResult } from "@/lib/errors/action-result";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { authorizeProspectMutation } from "@/features/records/prospect-actions";
import type { ProspectRecordActionState } from "@/features/records/prospect-action-states";
import {
  bulkImportProspectRowEditSchema,
  previewProspectBulkImportSchema,
  prospectBulkImportJobActionSchema,
} from "@/features/records/prospect-import-schemas";
import {
  cancelProspectBulkImportRun,
  parseProspectRows,
  triggerProspectBulkImport,
  validateProspectImportRow,
  type ParsedRow,
  type ProspectImportPreviewRow,
  type RowResult,
} from "@/lib/inngest/functions/prospect-bulk-import";

function validTenantImportPath(tenantId: string, filePath: string) {
  return filePath.startsWith(`tenants/${tenantId}/prospect-imports/`);
}

function mapCreateJobError(message: string): ProspectRecordActionState {
  if (message.includes("PROSPECT_BULK_IMPORT_FORBIDDEN")) {
    return fail(
      "FORBIDDEN",
      "You do not have access to import prospects for this tenant.",
    );
  }

  if (message.includes("PROSPECT_BULK_IMPORT_MODULE_DISABLED")) {
    return fail(
      "MODULE_DISABLED",
      "Records is not enabled for this workspace.",
    );
  }

  if (
    message.includes("PROSPECT_BULK_IMPORT_TENANT_NOT_FOUND") ||
    message.includes("PROSPECT_BULK_IMPORT_TENANT_SUSPENDED") ||
    message.includes("PROSPECT_BULK_IMPORT_TENANT_NOT_ACTIVE")
  ) {
    return fail("NOT_FOUND", "This tenant is not available.");
  }

  return fail(
    "INTERNAL_ERROR",
    "The prospect import could not be started. Try again.",
  );
}

function mapJobActionError(message: string): ProspectRecordActionState {
  if (message.includes("PROSPECT_BULK_IMPORT_FORBIDDEN")) {
    return fail(
      "FORBIDDEN",
      "You do not have access to manage prospect imports for this tenant.",
    );
  }

  if (message.includes("PROSPECT_BULK_IMPORT_NOT_FOUND")) {
    return fail("NOT_FOUND", "This import job is not available.");
  }

  if (message.includes("PROSPECT_BULK_IMPORT_NOT_CANCELLABLE")) {
    return fail(
      "CONFLICT",
      "This import has already finished and cannot be cancelled.",
    );
  }

  if (message.includes("PROSPECT_BULK_IMPORT_NOT_RETRYABLE")) {
    return fail(
      "CONFLICT",
      "This import is still running and cannot be retried yet.",
    );
  }

  if (message.includes("PROSPECT_BULK_IMPORT_NOTHING_TO_RETRY")) {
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
    .from("prospect-imports")
    .download(filePath);

  if (downloadError || !fileData) {
    return fail(
      "INTERNAL_ERROR",
      "The uploaded file could not be read. Upload it again and retry.",
    );
  }

  const buffer = Buffer.from(await fileData.arrayBuffer());

  try {
    const { allRows } = await parseProspectRows(buffer, fileName);
    return ok({ allRows, totalRows: allRows.length });
  } catch (error) {
    const reason =
      error instanceof Error
        ? error.message
        : "PROSPECT_BULK_IMPORT_PARSE_FAILED";
    if (reason.includes("PROSPECT_BULK_IMPORT_MISSING_COLUMNS")) {
      return fail(
        "VALIDATION_FAILED",
        reason.replace(
          "PROSPECT_BULK_IMPORT_MISSING_COLUMNS:",
          "The workbook is missing required columns:",
        ),
      );
    }
    if (reason.includes("PROSPECT_BULK_IMPORT_TOO_MANY_ROWS")) {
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
// or hand-correct data before any prospect records are created.
export async function previewProspectBulkImport(input: {
  tenantId: string;
  tenantSlug: string;
  filePath: string;
  fileName: string;
}): Promise<
  ActionResult<{ allRows: ProspectImportPreviewRow[]; totalRows: number }>
> {
  const parsed = previewProspectBulkImportSchema.safeParse(input);
  if (!parsed.success) {
    return fail("VALIDATION_FAILED", "Upload a valid file first.");
  }

  if (!validTenantImportPath(parsed.data.tenantId, parsed.data.filePath)) {
    return fail(
      "VALIDATION_FAILED",
      "Upload a valid prospect import file for this tenant.",
    );
  }

  const permission = await authorizeProspectMutation(parsed.data.tenantId);
  if (!permission.ok) {
    return permission;
  }

  return downloadAndParse(parsed.data.filePath, parsed.data.fileName);
}

function reValidateRows(
  rows: {
    rowNumber: number;
    firstName: string;
    lastName: string;
    email: string;
    phone: string;
    dateOfBirth: string;
  }[],
) {
  const seenEmails = new Set<string>();
  const seenNamesWithoutEmail = new Map<string, number>();
  const parsedRows: ParsedRow[] = [];
  const results: RowResult[] = [];

  for (const raw of rows) {
    const { parsed, row: previewRow } = validateProspectImportRow(raw, {
      seenEmails,
      seenNamesWithoutEmail,
    });
    if (parsed) {
      parsedRows.push(parsed);
    } else {
      results.push({
        rowNumber: previewRow.rowNumber,
        displayName:
          [previewRow.firstName, previewRow.lastName]
            .filter(Boolean)
            .join(" ") || undefined,
        email: previewRow.email || undefined,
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

  return { parsedRows, results };
}

// Re-validates the (possibly hand-edited) rows the user confirmed in the
// preview dialog, then creates the job and triggers the worker with those
// exact rows.
export async function confirmProspectBulkImport(input: {
  tenantId: string;
  tenantSlug: string;
  filePath: string;
  fileName: string;
  rows: {
    rowNumber: number;
    firstName: string;
    lastName: string;
    email: string;
    phone: string;
    dateOfBirth: string;
  }[];
}): Promise<ActionResult<{ id: string }>> {
  const parsed = bulkImportProspectRowEditSchema.safeParse(input);
  if (!parsed.success) {
    return fail("VALIDATION_FAILED", "Check the rows you are importing.");
  }

  if (!validTenantImportPath(parsed.data.tenantId, parsed.data.filePath)) {
    return fail(
      "VALIDATION_FAILED",
      "Upload a valid prospect import file for this tenant.",
    );
  }

  const permission = await authorizeProspectMutation(parsed.data.tenantId);
  if (!permission.ok) {
    return permission;
  }

  const { parsedRows, results } = reValidateRows(parsed.data.rows);

  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc(
    "create_prospect_bulk_import_job",
    {
      p_tenant_id: parsed.data.tenantId,
      p_tenant_slug: parsed.data.tenantSlug,
      p_file_path: parsed.data.filePath,
      p_file_name: parsed.data.fileName,
      p_total_rows: parsedRows.length + results.length,
    },
  );

  if (error) {
    return mapCreateJobError(error.message);
  }

  const row = Array.isArray(data) ? data[0] : data;
  const importId = row?.id as string | undefined;

  if (!importId) {
    return fail("INTERNAL_ERROR", "The prospect import could not be started.");
  }

  await triggerProspectBulkImport({
    importId,
    tenantId: parsed.data.tenantId,
    tenantSlug: parsed.data.tenantSlug,
    actorProfileId: permission.data.actor.profileId,
    filePath: parsed.data.filePath,
    fileName: parsed.data.fileName,
    overrideRows: parsedRows,
    overrideResults: results,
  });

  revalidatePath(`/${parsed.data.tenantSlug}/records/prospects`);

  return ok(
    { id: importId },
    "Import started. Results will appear here once processing completes.",
  );
}

export async function cancelProspectBulkImport(
  _previousState: ProspectRecordActionState,
  formData: FormData,
): Promise<ProspectRecordActionState> {
  const parsed = prospectBulkImportJobActionSchema.safeParse({
    tenantId: formData.get("tenantId"),
    tenantSlug: formData.get("tenantSlug"),
    importId: formData.get("importId"),
  });

  if (!parsed.success) {
    return fail("VALIDATION_FAILED", "Choose a valid import job.");
  }

  const permission = await authorizeProspectMutation(parsed.data.tenantId);
  if (!permission.ok) {
    return permission;
  }

  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc(
    "cancel_prospect_bulk_import_job",
    {
      p_tenant_id: parsed.data.tenantId,
      p_tenant_slug: parsed.data.tenantSlug,
      p_import_id: parsed.data.importId,
    },
  );

  if (error) {
    return mapJobActionError(error.message);
  }

  const row = Array.isArray(data) ? data[0] : data;
  const importId = row?.id as string | undefined;
  if (!importId) {
    return fail("INTERNAL_ERROR", "The import could not be cancelled.");
  }

  await cancelProspectBulkImportRun(importId, parsed.data.tenantId);

  revalidatePath(`/${parsed.data.tenantSlug}/records/prospects`);

  return ok({ id: importId }, "Import cancelled.");
}

// Downloads the ORIGINAL file again and returns only the rows the job
// already recorded as failed, for the same edit dialog used at initial
// import - a pure read, no RPC mutation.
export async function previewProspectBulkImportRetry(input: {
  tenantId: string;
  tenantSlug: string;
  filePath: string;
  fileName: string;
  rowNumbers: number[];
}): Promise<
  ActionResult<{ allRows: ProspectImportPreviewRow[]; totalRows: number }>
> {
  const permission = await authorizeProspectMutation(input.tenantId);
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

// Flips the job to 'queued' (via retry_prospect_bulk_import_job, which also
// re-derives the authoritative failed-row set and writes the audit event)
// and triggers the worker with the edited rows, merged into the same job on
// completion.
export async function confirmProspectBulkImportRetry(input: {
  tenantId: string;
  tenantSlug: string;
  importId: string;
  rows: {
    rowNumber: number;
    firstName: string;
    lastName: string;
    email: string;
    phone: string;
    dateOfBirth: string;
  }[];
}): Promise<ActionResult<{ id: string }>> {
  const parsed = prospectBulkImportJobActionSchema.safeParse({
    tenantId: input.tenantId,
    tenantSlug: input.tenantSlug,
    importId: input.importId,
  });
  if (!parsed.success) {
    return fail("VALIDATION_FAILED", "Choose a valid import job.");
  }

  const permission = await authorizeProspectMutation(parsed.data.tenantId);
  if (!permission.ok) {
    return permission;
  }

  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc("retry_prospect_bulk_import_job", {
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

  const { parsedRows, results } = reValidateRows(input.rows);

  await triggerProspectBulkImport({
    importId,
    tenantId: parsed.data.tenantId,
    tenantSlug: parsed.data.tenantSlug,
    actorProfileId: permission.data.actor.profileId,
    filePath,
    fileName,
    overrideRows: parsedRows,
    overrideResults: results,
    isRetry: true,
  });

  revalidatePath(`/${parsed.data.tenantSlug}/records/prospects`);

  return ok(
    { id: importId },
    `Retrying ${retryRowNumbers.length} failed row${retryRowNumbers.length === 1 ? "" : "s"}.`,
  );
}
