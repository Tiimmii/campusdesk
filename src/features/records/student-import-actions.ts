"use server";

import { revalidatePath } from "next/cache";

import { fail, ok, type ActionResult } from "@/lib/errors/action-result";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { authorizeMutation } from "@/features/records/actions";
import {
  getStudentAccountRequirement,
  listActiveAcademicLevelOptions,
  listActiveDepartmentOptions,
} from "@/features/records/queries";
import type { StudentRecordActionState } from "@/features/records/action-states";
import {
  bulkImportRowEditSchema,
  previewStudentBulkImportSchema,
  studentBulkImportJobActionSchema,
} from "@/features/records/student-import-schemas";
import {
  cancelStudentBulkImportRun,
  parseRows,
  triggerStudentBulkImport,
  validateStudentImportRow,
  type ParsedRow,
  type RowResult,
  type StudentImportPreviewRow,
} from "@/lib/inngest/functions/student-bulk-import";

function validTenantImportPath(tenantId: string, filePath: string) {
  return filePath.startsWith(`tenants/${tenantId}/student-imports/`);
}

function mapCreateJobError(message: string): StudentRecordActionState {
  if (message.includes("STUDENT_BULK_IMPORT_FORBIDDEN")) {
    return fail(
      "FORBIDDEN",
      "You do not have access to import students for this tenant.",
    );
  }

  if (message.includes("STUDENT_BULK_IMPORT_MODULE_DISABLED")) {
    return fail(
      "MODULE_DISABLED",
      "Student records are not enabled for this workspace.",
    );
  }

  if (
    message.includes("STUDENT_BULK_IMPORT_TENANT_NOT_FOUND") ||
    message.includes("STUDENT_BULK_IMPORT_TENANT_SUSPENDED") ||
    message.includes("STUDENT_BULK_IMPORT_TENANT_NOT_ACTIVE")
  ) {
    return fail("NOT_FOUND", "This tenant is not available.");
  }

  return fail(
    "INTERNAL_ERROR",
    "The student import could not be started. Try again.",
  );
}

function mapJobActionError(message: string): StudentRecordActionState {
  if (message.includes("STUDENT_BULK_IMPORT_FORBIDDEN")) {
    return fail(
      "FORBIDDEN",
      "You do not have access to manage student imports for this tenant.",
    );
  }

  if (message.includes("STUDENT_BULK_IMPORT_NOT_FOUND")) {
    return fail("NOT_FOUND", "This import job is not available.");
  }

  if (message.includes("STUDENT_BULK_IMPORT_NOT_CANCELLABLE")) {
    return fail(
      "CONFLICT",
      "This import has already finished and cannot be cancelled.",
    );
  }

  if (message.includes("STUDENT_BULK_IMPORT_NOT_RETRYABLE")) {
    return fail(
      "CONFLICT",
      "This import is still running and cannot be retried yet.",
    );
  }

  if (message.includes("STUDENT_BULK_IMPORT_NOTHING_TO_RETRY")) {
    return fail(
      "VALIDATION_FAILED",
      "This import has no failed rows to retry.",
    );
  }

  return fail("INTERNAL_ERROR", "The request could not be completed.");
}

async function downloadAndParse(
  tenantId: string,
  filePath: string,
  fileName: string,
) {
  const supabase = await createServerSupabaseClient();
  const { data: fileData, error: downloadError } = await supabase.storage
    .from("student-imports")
    .download(filePath);

  if (downloadError || !fileData) {
    return fail(
      "INTERNAL_ERROR",
      "The uploaded file could not be read. Upload it again and retry.",
    );
  }

  const buffer = Buffer.from(await fileData.arrayBuffer());
  const [studentAccountRequirement, academicLevels, departments] =
    await Promise.all([
      getStudentAccountRequirement(tenantId),
      listActiveAcademicLevelOptions(tenantId),
      listActiveDepartmentOptions(tenantId),
    ]);

  try {
    const { allRows } = await parseRows(buffer, fileName, {
      academicLevels,
      departments,
      studentAccountRequirement,
    });
    return ok({
      allRows,
      totalRows: allRows.length,
      studentAccountRequirement,
    });
  } catch (error) {
    const reason =
      error instanceof Error
        ? error.message
        : "STUDENT_BULK_IMPORT_PARSE_FAILED";
    if (reason.includes("STUDENT_BULK_IMPORT_MISSING_COLUMNS")) {
      return fail(
        "VALIDATION_FAILED",
        reason.replace(
          "STUDENT_BULK_IMPORT_MISSING_COLUMNS:",
          "The workbook is missing required columns:",
        ),
      );
    }
    if (reason.includes("STUDENT_BULK_IMPORT_TOO_MANY_ROWS")) {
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
// or hand-correct data before any student records/accounts are created.
export async function previewStudentBulkImport(input: {
  tenantId: string;
  tenantSlug: string;
  filePath: string;
  fileName: string;
}): Promise<
  ActionResult<{
    allRows: StudentImportPreviewRow[];
    totalRows: number;
    studentAccountRequirement: string;
  }>
> {
  const parsed = previewStudentBulkImportSchema.safeParse(input);
  if (!parsed.success) {
    return fail("VALIDATION_FAILED", "Upload a valid file first.");
  }

  if (!validTenantImportPath(parsed.data.tenantId, parsed.data.filePath)) {
    return fail(
      "VALIDATION_FAILED",
      "Upload a valid student import file for this tenant.",
    );
  }

  const permission = await authorizeMutation(parsed.data.tenantId, {
    academicLevelId: null,
    departmentId: null,
  });
  if (!permission.ok) {
    return permission;
  }

  return downloadAndParse(
    parsed.data.tenantId,
    parsed.data.filePath,
    parsed.data.fileName,
  );
}

async function reValidateRows(
  tenantId: string,
  rows: {
    rowNumber: number;
    firstName: string;
    lastName: string;
    admissionNumber: string;
    dateOfBirth: string;
    gender: string;
    academicLevelText: string;
    departmentText: string;
    requestAccount: boolean;
    accountEmail: string;
  }[],
) {
  const [studentAccountRequirement, academicLevels, departments] =
    await Promise.all([
      getStudentAccountRequirement(tenantId),
      listActiveAcademicLevelOptions(tenantId),
      listActiveDepartmentOptions(tenantId),
    ]);
  const seenAdmissionNumbers = new Set<string>();
  const seenNamesWithoutAdmissionNumber = new Map<string, number>();
  const parsedRows: ParsedRow[] = [];
  const results: RowResult[] = [];

  for (const raw of rows) {
    const { parsed, row: previewRow } = validateStudentImportRow(raw, {
      academicLevels,
      departments,
      studentAccountRequirement,
      seenAdmissionNumbers,
      seenNamesWithoutAdmissionNumber,
    });
    if (parsed) {
      parsedRows.push(parsed);
    } else {
      results.push({
        rowNumber: previewRow.rowNumber,
        admissionNumber: previewRow.admissionNumber || null,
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

  return { parsedRows, results, academicLevels, departments };
}

// Re-validates the (possibly hand-edited) rows the user confirmed in the
// preview dialog, then creates the job and triggers the worker with those
// exact rows - re-validating here, not trusting the client-supplied status,
// is what keeps this authoritative.
export async function confirmStudentBulkImport(input: {
  tenantId: string;
  tenantSlug: string;
  filePath: string;
  fileName: string;
  rows: {
    rowNumber: number;
    firstName: string;
    lastName: string;
    admissionNumber: string;
    dateOfBirth: string;
    gender: string;
    academicLevelText: string;
    departmentText: string;
    requestAccount: boolean;
    accountEmail: string;
  }[];
}): Promise<ActionResult<{ id: string }>> {
  const parsed = bulkImportRowEditSchema.safeParse(input);
  if (!parsed.success) {
    return fail("VALIDATION_FAILED", "Check the rows you are importing.");
  }

  if (!validTenantImportPath(parsed.data.tenantId, parsed.data.filePath)) {
    return fail(
      "VALIDATION_FAILED",
      "Upload a valid student import file for this tenant.",
    );
  }

  const permission = await authorizeMutation(parsed.data.tenantId, {
    academicLevelId: null,
    departmentId: null,
  });
  if (!permission.ok) {
    return permission;
  }

  const { parsedRows, results, academicLevels, departments } =
    await reValidateRows(parsed.data.tenantId, parsed.data.rows);
  const studentAccountRequirement = await getStudentAccountRequirement(
    parsed.data.tenantId,
  );

  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc("create_student_bulk_import_job", {
    p_tenant_id: parsed.data.tenantId,
    p_tenant_slug: parsed.data.tenantSlug,
    p_file_path: parsed.data.filePath,
    p_file_name: parsed.data.fileName,
    p_total_rows: parsedRows.length + results.length,
  });

  if (error) {
    return mapCreateJobError(error.message);
  }

  const row = Array.isArray(data) ? data[0] : data;
  const importId = row?.id as string | undefined;

  if (!importId) {
    return fail("INTERNAL_ERROR", "The student import could not be started.");
  }

  await triggerStudentBulkImport({
    importId,
    tenantId: parsed.data.tenantId,
    tenantSlug: parsed.data.tenantSlug,
    actorProfileId: permission.data.actor.profileId,
    filePath: parsed.data.filePath,
    fileName: parsed.data.fileName,
    studentAccountRequirement,
    academicLevels,
    departments,
    overrideRows: parsedRows,
    overrideResults: results,
  });

  revalidatePath(`/${parsed.data.tenantSlug}/records/students`);

  return ok(
    { id: importId },
    "Import started. Results will appear here once processing completes.",
  );
}

export async function cancelStudentBulkImport(
  _previousState: StudentRecordActionState,
  formData: FormData,
): Promise<StudentRecordActionState> {
  const parsed = studentBulkImportJobActionSchema.safeParse({
    tenantId: formData.get("tenantId"),
    tenantSlug: formData.get("tenantSlug"),
    importId: formData.get("importId"),
  });

  if (!parsed.success) {
    return fail("VALIDATION_FAILED", "Choose a valid import job.");
  }

  const permission = await authorizeMutation(parsed.data.tenantId, {
    academicLevelId: null,
    departmentId: null,
  });
  if (!permission.ok) {
    return permission;
  }

  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc("cancel_student_bulk_import_job", {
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
  await cancelStudentBulkImportRun(importId, parsed.data.tenantId);

  revalidatePath(`/${parsed.data.tenantSlug}/records/students`);

  return ok({ id: importId }, "Import cancelled.");
}

// Downloads the ORIGINAL file again and returns only the rows the job
// already recorded as failed, for the same edit dialog used at initial
// import - a pure read, no RPC mutation, so closing the dialog without
// confirming leaves the job untouched.
export async function previewStudentBulkImportRetry(input: {
  tenantId: string;
  tenantSlug: string;
  filePath: string;
  fileName: string;
  rowNumbers: number[];
}): Promise<
  ActionResult<{
    allRows: StudentImportPreviewRow[];
    totalRows: number;
    studentAccountRequirement: string;
  }>
> {
  const permission = await authorizeMutation(input.tenantId, {
    academicLevelId: null,
    departmentId: null,
  });
  if (!permission.ok) {
    return permission;
  }

  const result = await downloadAndParse(
    input.tenantId,
    input.filePath,
    input.fileName,
  );
  if (!result.ok) {
    return result;
  }

  const rowNumberSet = new Set(input.rowNumbers);
  const allRows = result.data.allRows.filter((row) =>
    rowNumberSet.has(row.rowNumber),
  );

  return ok({
    allRows,
    totalRows: allRows.length,
    studentAccountRequirement: result.data.studentAccountRequirement,
  });
}

// Actually flips the job to 'queued' (via retry_student_bulk_import_job,
// which also re-derives the authoritative failed-row set and writes the
// audit event) and triggers the worker with the edited rows, merged into
// the same job on completion.
export async function confirmStudentBulkImportRetry(input: {
  tenantId: string;
  tenantSlug: string;
  importId: string;
  rows: {
    rowNumber: number;
    firstName: string;
    lastName: string;
    admissionNumber: string;
    dateOfBirth: string;
    gender: string;
    academicLevelText: string;
    departmentText: string;
    requestAccount: boolean;
    accountEmail: string;
  }[];
}): Promise<ActionResult<{ id: string }>> {
  const parsed = studentBulkImportJobActionSchema.safeParse({
    tenantId: input.tenantId,
    tenantSlug: input.tenantSlug,
    importId: input.importId,
  });
  if (!parsed.success) {
    return fail("VALIDATION_FAILED", "Choose a valid import job.");
  }

  const permission = await authorizeMutation(parsed.data.tenantId, {
    academicLevelId: null,
    departmentId: null,
  });
  if (!permission.ok) {
    return permission;
  }

  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc("retry_student_bulk_import_job", {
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

  const { parsedRows, results, academicLevels, departments } =
    await reValidateRows(parsed.data.tenantId, input.rows);
  const studentAccountRequirement = await getStudentAccountRequirement(
    parsed.data.tenantId,
  );

  await triggerStudentBulkImport({
    importId,
    tenantId: parsed.data.tenantId,
    tenantSlug: parsed.data.tenantSlug,
    actorProfileId: permission.data.actor.profileId,
    filePath,
    fileName,
    studentAccountRequirement,
    academicLevels,
    departments,
    overrideRows: parsedRows,
    overrideResults: results,
    isRetry: true,
  });

  revalidatePath(`/${parsed.data.tenantSlug}/records/students`);

  return ok(
    { id: importId },
    `Retrying ${retryRowNumbers.length} failed row${retryRowNumbers.length === 1 ? "" : "s"}.`,
  );
}
