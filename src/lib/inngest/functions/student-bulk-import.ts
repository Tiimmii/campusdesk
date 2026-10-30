import "server-only";

import { Readable } from "node:stream";

import type { Worksheet } from "exceljs";
import Excel from "exceljs";
import { NonRetriableError } from "inngest";

import {
  AUDIT_ACTIONS,
  AUDIT_ENTITY_TYPES,
  AUDIT_MODULE_SLUGS,
  AUDIT_OUTCOMES,
  AUDIT_SOURCES,
  describeAuditEvent,
} from "@/lib/audit/events";
import { inngest } from "@/lib/inngest/client";
import {
  buildEventEnvelope,
  type InngestEventEnvelope,
} from "@/lib/inngest/events";
import { createServiceRoleSupabaseClient } from "@/lib/supabase/service-role";
import {
  resolveStudentAccountDecision,
  type StudentAccountRequirement,
} from "@/features/records/student-account-policy";
import {
  deliverStudentInvitation,
  type StudentInvitationDeliveryResult,
} from "@/features/records/student-invitation-service";

const STUDENT_BULK_IMPORT_EVENT_NAME = "student.bulk_import.requested";
const STUDENT_BULK_IMPORT_CANCEL_EVENT_NAME = "student.bulk_import.cancelled";

export const STUDENT_BULK_IMPORT_MAX_ROWS = 500;

type NamedOption = { id: string; name: string };

type StudentBulkImportEventData = {
  importId: string;
  tenantId: string;
  tenantSlug: string;
  actorProfileId: string;
  filePath: string;
  fileName: string;
  studentAccountRequirement: StudentAccountRequirement;
  academicLevels: NamedOption[];
  departments: NamedOption[];
  // Present only for a retry run - limits row processing to exactly these
  // row numbers and tells complete_student_bulk_import_job to merge the
  // result into the job's existing row_results instead of replacing it.
  retryRowNumbers?: number[];
  // Present when the browser preview/edit dialog already validated the
  // final row set (a user may have hand-corrected a few fields there) -
  // skips downloading/parsing filePath entirely and uses these directly.
  overrideRows?: ParsedRow[];
  overrideResults?: RowResult[];
  // Decoupled from retryRowNumbers/overrideRows - either path can be a
  // retry, so this alone drives complete_student_bulk_import_job's p_retry.
  isRetry?: boolean;
};

type RowOutcome =
  | "created"
  | "created_with_account"
  | "created_account_failed"
  | "created_account_rejected"
  | "skipped_duplicate_in_file"
  | "skipped_existing_admission_number"
  | "failed";

export type RowResult = {
  rowNumber: number;
  admissionNumber: string | null;
  displayName?: string;
  accountEmail?: string;
  outcome: RowOutcome;
  reason?: string;
};

export type ParsedRow = {
  rowNumber: number;
  firstName: string;
  lastName: string;
  admissionNumber: string | null;
  dateOfBirth: string | null;
  gender: string | null;
  academicLevelId: string | null;
  departmentId: string | null;
  requestAccount: boolean;
  accountEmail: string | null;
};

// One entry per data row, valid or not, carrying every raw field (not just
// resolved academicLevelId/departmentId) so a preview UI can show and edit
// every row - not just the ones that already parsed cleanly.
export type StudentImportPreviewRow = {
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
  status: "valid" | "invalid" | "duplicate_in_file";
  reason?: string;
};

type StudentRpcRow = { id: string };

export async function triggerStudentBulkImport(
  data: StudentBulkImportEventData,
) {
  return inngest.send({
    name: STUDENT_BULK_IMPORT_EVENT_NAME,
    data: buildEventEnvelope<StudentBulkImportEventData>(data, {
      tenantId: data.tenantId,
      actorUserId: data.actorProfileId,
      version: 1,
    }),
  });
}

// Sent by the "Cancel" Server Action. processStudentBulkImport's cancelOn
// config matches this against the triggering event by importId and stops
// the run - a best-effort signal, since a run that has already reached
// complete-batch will have finished before this arrives either way.
export async function cancelStudentBulkImportRun(
  importId: string,
  tenantId: string,
) {
  return inngest.send({
    name: STUDENT_BULK_IMPORT_CANCEL_EVENT_NAME,
    data: buildEventEnvelope<{ importId: string }>(
      { importId },
      { tenantId, version: 1 },
    ),
  });
}

function cellText(value: unknown): string {
  if (value === null || value === undefined) {
    return "";
  }

  if (typeof value === "object") {
    if (value instanceof Date) {
      const year = value.getFullYear();
      const month = String(value.getMonth() + 1).padStart(2, "0");
      const day = String(value.getDate()).padStart(2, "0");
      return `${year}-${month}-${day}`;
    }

    if (
      "text" in value &&
      typeof (value as { text: unknown }).text === "string"
    ) {
      return (value as { text: string }).text;
    }
    if (
      "richText" in value &&
      Array.isArray((value as { richText: unknown }).richText)
    ) {
      return (value as { richText: { text: string }[] }).richText
        .map((part) => part.text)
        .join("");
    }
    if ("result" in value) {
      return cellText((value as { result: unknown }).result);
    }
    return "";
  }

  return String(value);
}

function normalizedHeaders(worksheet: Worksheet): Map<string, number> {
  const headerRow = worksheet.getRow(1);
  const headers = new Map<string, number>();

  headerRow.eachCell({ includeEmpty: false }, (cell, colNumber) => {
    const key = cellText(cell.value).trim().toLowerCase();
    if (key) {
      headers.set(key, colNumber);
    }
  });

  return headers;
}

function headerColumn(headers: Map<string, number>, ...names: string[]) {
  for (const name of names) {
    const column = headers.get(name.toLowerCase());
    if (column) {
      return column;
    }
  }
  return null;
}

async function loadWorksheet(buffer: Buffer, fileName: string) {
  const isCsv = fileName.toLowerCase().endsWith(".csv");

  if (isCsv) {
    const workbook = new Excel.Workbook();
    return workbook.csv.read(Readable.from(buffer));
  }

  const workbook = new Excel.Workbook();
  const load = workbook.xlsx.load.bind(workbook.xlsx) as (
    data: unknown,
  ) => Promise<Excel.Workbook>;
  await load(buffer);
  const worksheet = workbook.worksheets[0];
  if (!worksheet) {
    throw new Error("STUDENT_BULK_IMPORT_NO_WORKSHEET");
  }
  return worksheet;
}

function yesLike(value: string) {
  return ["yes", "true", "1"].includes(value.trim().toLowerCase());
}

function findOptionId(options: NamedOption[], value: string) {
  const normalized = value.trim().toLowerCase();
  if (!normalized) {
    return null;
  }
  return (
    options.find((option) => option.name.trim().toLowerCase() === normalized)
      ?.id ?? null
  );
}

function isIsoDate(value: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(value);
}

function userFacingStudentBulkImportFailureReason(reason: string) {
  if (reason.includes("STUDENT_BULK_IMPORT_DOWNLOAD_FAILED")) {
    return "The uploaded file could not be downloaded. Upload it again and retry the import.";
  }

  if (reason.includes("STUDENT_BULK_IMPORT_NO_WORKSHEET")) {
    return "The workbook does not contain a readable worksheet.";
  }

  if (reason.includes("STUDENT_BULK_IMPORT_MISSING_COLUMNS")) {
    return reason.replace(
      "STUDENT_BULK_IMPORT_MISSING_COLUMNS:",
      "The workbook is missing required columns:",
    );
  }

  if (reason.includes("STUDENT_BULK_IMPORT_TOO_MANY_ROWS")) {
    return `The workbook has more than ${STUDENT_BULK_IMPORT_MAX_ROWS} student rows. Split it into smaller files and retry.`;
  }

  if (reason.includes("Cannot read properties of undefined")) {
    return "The uploaded workbook could not be read. Export it again as a standard .xlsx file and retry the import.";
  }

  if (
    reason.includes("End of data reached") ||
    reason.includes("Corrupted zip")
  ) {
    return "The uploaded workbook appears to be corrupted. Export it again as a standard .xlsx file and retry the import.";
  }

  return "The student import could not be processed. Check that the file is a valid .xlsx or .csv import template and retry.";
}

// Validates one already-extracted row against the current academic-
// structure/account-policy catalogs and the set of admission numbers
// already seen earlier in the same file. Pure aside from mutating
// seenAdmissionNumbers (matching the original loop's within-file duplicate
// tracking) - reused by both the streaming worksheet parse below and the
// preview/confirm Server Actions re-validating a possibly hand-edited row.
export function validateStudentImportRow(
  raw: {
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
  },
  context: {
    academicLevels: NamedOption[];
    departments: NamedOption[];
    studentAccountRequirement: StudentAccountRequirement;
    seenAdmissionNumbers: Set<string>;
    // Admission number is optional, and the duplicate check above only
    // fires when one is present - two rows with the same name and both
    // missing an admission number would otherwise sail through as two
    // distinct "valid" students with no signal anything was off. Keyed
    // separately from seenAdmissionNumbers so a row WITH an admission
    // number is never second-guessed by a same-named row that has none.
    seenNamesWithoutAdmissionNumber: Map<string, number>;
  },
): { row: StudentImportPreviewRow; parsed: ParsedRow | null } {
  const firstName = raw.firstName.trim();
  const lastName = raw.lastName.trim();
  const admissionNumber = raw.admissionNumber.trim();
  const dateOfBirth = raw.dateOfBirth.trim();
  const gender = raw.gender.trim();
  const academicLevelText = raw.academicLevelText.trim();
  const departmentText = raw.departmentText.trim();
  const requestAccount = raw.requestAccount;
  const accountEmail = raw.accountEmail.trim().toLowerCase();

  const base = {
    rowNumber: raw.rowNumber,
    firstName,
    lastName,
    admissionNumber,
    dateOfBirth,
    gender,
    academicLevelText,
    departmentText,
    requestAccount,
    accountEmail,
  };

  if (!firstName || !lastName) {
    return {
      row: {
        ...base,
        status: "invalid",
        reason: "Missing firstName or lastName.",
      },
      parsed: null,
    };
  }

  if (dateOfBirth && !isIsoDate(dateOfBirth)) {
    return {
      row: {
        ...base,
        status: "invalid",
        reason: "dateOfBirth must use YYYY-MM-DD.",
      },
      parsed: null,
    };
  }

  const academicLevelId = academicLevelText
    ? findOptionId(context.academicLevels, academicLevelText)
    : null;
  if (academicLevelText && !academicLevelId) {
    return {
      row: {
        ...base,
        status: "invalid",
        reason: `Academic level "${academicLevelText}" was not found.`,
      },
      parsed: null,
    };
  }

  const departmentId = departmentText
    ? findOptionId(context.departments, departmentText)
    : null;
  if (departmentText && !departmentId) {
    return {
      row: {
        ...base,
        status: "invalid",
        reason: `Department "${departmentText}" was not found.`,
      },
      parsed: null,
    };
  }

  const decision = resolveStudentAccountDecision(
    context.studentAccountRequirement,
    requestAccount,
  );
  if (
    decision.kind === "create" &&
    (!accountEmail || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(accountEmail))
  ) {
    return {
      row: {
        ...base,
        status: "invalid",
        reason:
          "accountEmail is required when a student account will be created.",
      },
      parsed: null,
    };
  }

  const normalizedAdmissionNumber = admissionNumber.toLowerCase();
  if (
    normalizedAdmissionNumber &&
    context.seenAdmissionNumbers.has(normalizedAdmissionNumber)
  ) {
    return {
      row: {
        ...base,
        status: "duplicate_in_file",
        reason:
          "Duplicate admission number within this file - only the first occurrence is imported.",
      },
      parsed: null,
    };
  }
  if (normalizedAdmissionNumber) {
    context.seenAdmissionNumbers.add(normalizedAdmissionNumber);
  }

  // Same first+last name isn't a reliable duplicate signal on its own (two
  // different students can share a name), so this warns instead of
  // auto-skipping the way the admission-number check above does - the row
  // still imports unless the reviewer removes or edits it.
  let nameWarning: string | undefined;
  if (!normalizedAdmissionNumber) {
    const nameKey = `${firstName.toLowerCase()}|${lastName.toLowerCase()}`;
    const firstSeenRow = context.seenNamesWithoutAdmissionNumber.get(nameKey);
    if (firstSeenRow) {
      nameWarning = `Same name as row ${firstSeenRow}, and neither has an admission number to confirm they're different students - check before importing.`;
    } else {
      context.seenNamesWithoutAdmissionNumber.set(nameKey, raw.rowNumber);
    }
  }

  return {
    row: { ...base, status: "valid", reason: nameWarning },
    parsed: {
      rowNumber: raw.rowNumber,
      firstName,
      lastName,
      admissionNumber: admissionNumber || null,
      dateOfBirth: dateOfBirth || null,
      gender: gender || null,
      academicLevelId,
      departmentId,
      requestAccount,
      accountEmail: accountEmail || null,
    },
  };
}

export async function parseRows(
  buffer: Buffer,
  fileName: string,
  options: {
    academicLevels: NamedOption[];
    departments: NamedOption[];
    studentAccountRequirement: StudentAccountRequirement;
  },
): Promise<{
  rows: ParsedRow[];
  results: RowResult[];
  allRows: StudentImportPreviewRow[];
  totalRows: number;
}> {
  const worksheet = await loadWorksheet(buffer, fileName);
  const headers = normalizedHeaders(worksheet);

  const firstNameColumn = headerColumn(headers, "firstname", "first name");
  const lastNameColumn = headerColumn(headers, "lastname", "last name");
  const admissionNumberColumn = headerColumn(
    headers,
    "admissionnumber",
    "admission number",
  );
  const dateOfBirthColumn = headerColumn(
    headers,
    "dateofbirth",
    "date of birth",
  );
  const genderColumn = headerColumn(headers, "gender");
  const academicLevelColumn = headerColumn(
    headers,
    "academiclevel",
    "academic level",
  );
  const departmentColumn = headerColumn(headers, "department");
  const requestAccountColumn = headerColumn(
    headers,
    "requestaccount",
    "request account",
  );
  const accountEmailColumn = headerColumn(
    headers,
    "accountemail",
    "account email",
  );

  const missingHeaders = [
    !firstNameColumn ? "firstName" : null,
    !lastNameColumn ? "lastName" : null,
  ].filter((header): header is string => header !== null);
  if (missingHeaders.length > 0) {
    throw new Error(
      `STUDENT_BULK_IMPORT_MISSING_COLUMNS: ${missingHeaders.join(", ")}`,
    );
  }

  const totalDataRows = worksheet.rowCount - 1;
  if (totalDataRows > STUDENT_BULK_IMPORT_MAX_ROWS) {
    throw new Error("STUDENT_BULK_IMPORT_TOO_MANY_ROWS");
  }

  const rows: ParsedRow[] = [];
  const results: RowResult[] = [];
  const allRows: StudentImportPreviewRow[] = [];
  const seenAdmissionNumbers = new Set<string>();
  const seenNamesWithoutAdmissionNumber = new Map<string, number>();

  worksheet.eachRow({ includeEmpty: false }, (row, rowNumber) => {
    if (rowNumber === 1) {
      return;
    }

    const raw = {
      rowNumber,
      firstName: firstNameColumn
        ? cellText(row.getCell(firstNameColumn).value)
        : "",
      lastName: lastNameColumn
        ? cellText(row.getCell(lastNameColumn).value)
        : "",
      admissionNumber: admissionNumberColumn
        ? cellText(row.getCell(admissionNumberColumn).value)
        : "",
      dateOfBirth: dateOfBirthColumn
        ? cellText(row.getCell(dateOfBirthColumn).value)
        : "",
      gender: genderColumn ? cellText(row.getCell(genderColumn).value) : "",
      academicLevelText: academicLevelColumn
        ? cellText(row.getCell(academicLevelColumn).value)
        : "",
      departmentText: departmentColumn
        ? cellText(row.getCell(departmentColumn).value)
        : "",
      requestAccount: requestAccountColumn
        ? yesLike(cellText(row.getCell(requestAccountColumn).value))
        : false,
      accountEmail: accountEmailColumn
        ? cellText(row.getCell(accountEmailColumn).value)
        : "",
    };

    const { row: previewRow, parsed } = validateStudentImportRow(raw, {
      academicLevels: options.academicLevels,
      departments: options.departments,
      studentAccountRequirement: options.studentAccountRequirement,
      seenAdmissionNumbers,
      seenNamesWithoutAdmissionNumber,
    });
    allRows.push(previewRow);

    if (parsed) {
      rows.push(parsed);
      return;
    }

    results.push({
      rowNumber: previewRow.rowNumber,
      admissionNumber: previewRow.admissionNumber || null,
      displayName:
        [previewRow.firstName, previewRow.lastName].filter(Boolean).join(" ") ||
        undefined,
      accountEmail: previewRow.accountEmail || undefined,
      outcome:
        previewRow.status === "duplicate_in_file"
          ? "skipped_duplicate_in_file"
          : "failed",
      reason:
        previewRow.status === "duplicate_in_file"
          ? undefined
          : previewRow.reason,
    });
  });

  return { rows, results, allRows, totalRows: totalDataRows };
}

function rpcRow(data: unknown): StudentRpcRow | null {
  const row = Array.isArray(data) ? data[0] : data;
  if (row && typeof (row as StudentRpcRow).id === "string") {
    return row as StudentRpcRow;
  }
  return null;
}

function auditActionFor(result: StudentInvitationDeliveryResult) {
  if (result.outcome === "failed") {
    return AUDIT_ACTIONS.MEMBERSHIP_INVITATION_FAILED;
  }

  if (result.outcome === "unknown") {
    return AUDIT_ACTIONS.MEMBERSHIP_INVITATION_OUTCOME_UNKNOWN;
  }

  return result.previousInvitationStatus === "not_sent"
    ? AUDIT_ACTIONS.MEMBERSHIP_INVITATION_SENT
    : AUDIT_ACTIONS.MEMBERSHIP_INVITATION_RETRIED;
}

function auditOutcomeFor(result: StudentInvitationDeliveryResult) {
  if (result.outcome === "failed") {
    return AUDIT_OUTCOMES.FAILURE;
  }

  if (result.outcome === "unknown") {
    return AUDIT_OUTCOMES.PENDING;
  }

  return AUDIT_OUTCOMES.SUCCESS;
}

async function recordStudentInvitationAudit(input: {
  tenantId: string;
  actorProfileId: string;
  studentId: string;
  delivery: StudentInvitationDeliveryResult;
}) {
  const supabase = createServiceRoleSupabaseClient();
  const { data: moduleRow, error: moduleError } = await supabase
    .from("modules")
    .select("id")
    .eq("slug", AUDIT_MODULE_SLUGS.PLATFORM)
    .maybeSingle();

  if (moduleError || !moduleRow?.id) {
    return false;
  }

  const action = auditActionFor(input.delivery);
  const { error } = await supabase.from("audit_events").insert({
    tenant_id: input.tenantId,
    actor_profile_id: input.actorProfileId,
    actor_auth_user_id: null,
    membership_id: null,
    module_id: moduleRow.id,
    action,
    entity_type: AUDIT_ENTITY_TYPES.MEMBERSHIP,
    entity_id: input.delivery.membershipId,
    outcome: auditOutcomeFor(input.delivery),
    source: AUDIT_SOURCES.SYSTEM,
    previous_values: {
      invitationStatus: input.delivery.previousInvitationStatus,
    },
    new_values: {
      invitationStatus: input.delivery.invitationStatus,
      outcome: input.delivery.outcome,
    },
    data: {
      tenantId: input.tenantId,
      studentId: input.studentId,
      attemptNumber: input.delivery.attemptNumber,
      deliveryPath: input.delivery.deliveryPath,
      description: describeAuditEvent(action),
    },
  });

  return !error;
}

export const processStudentBulkImport = inngest.createFunction(
  {
    id: "process-student-bulk-import",
    triggers: [{ event: STUDENT_BULK_IMPORT_EVENT_NAME }],
    cancelOn: [
      {
        event: STUDENT_BULK_IMPORT_CANCEL_EVENT_NAME,
        match: "data.data.importId",
      },
    ],
    // Account-scoped so this shares a lane with processStaffBulkImport -
    // see that function's identical config for why.
    concurrency: {
      key: "'records-bulk-import-invite-relay'",
      limit: 1,
      scope: "account",
    },
  },
  async ({ event, step }) => {
    const envelope =
      event.data as InngestEventEnvelope<StudentBulkImportEventData>;
    const {
      importId,
      tenantId,
      tenantSlug,
      actorProfileId,
      filePath,
      fileName,
      studentAccountRequirement,
      academicLevels,
      departments,
      retryRowNumbers,
      overrideRows,
      overrideResults,
      isRetry: explicitIsRetry,
    } = envelope.data;
    const isRetry = Boolean(
      explicitIsRetry ?? (retryRowNumbers && retryRowNumbers.length > 0),
    );

    try {
      await step.run("mark-processing", async () => {
        const supabase = createServiceRoleSupabaseClient();
        await supabase.rpc("mark_student_bulk_import_processing", {
          p_import_id: importId,
        });
      });

      const { rows, results, totalRows } = await step.run(
        "download-and-parse",
        async () => {
          // The browser preview/edit dialog already downloaded, parsed, and
          // (possibly) let the user hand-correct this exact row set server-
          // side - re-downloading/re-parsing the file here would silently
          // discard those edits.
          if (overrideRows) {
            return {
              rows: overrideRows,
              results: overrideResults ?? [],
              totalRows: overrideRows.length + (overrideResults ?? []).length,
            };
          }

          const supabase = createServiceRoleSupabaseClient();
          const { data: fileData, error: downloadError } =
            await supabase.storage.from("student-imports").download(filePath);

          if (downloadError || !fileData) {
            throw new Error("STUDENT_BULK_IMPORT_DOWNLOAD_FAILED");
          }

          const buffer = Buffer.from(await fileData.arrayBuffer());
          const parsed = await parseRows(buffer, fileName, {
            academicLevels,
            departments,
            studentAccountRequirement,
          });
          if (!retryRowNumbers?.length) {
            return parsed;
          }

          const retrySet = new Set(retryRowNumbers);
          return {
            rows: parsed.rows.filter((row) => retrySet.has(row.rowNumber)),
            results: parsed.results.filter((result) =>
              retrySet.has(result.rowNumber),
            ),
            totalRows: parsed.totalRows,
          };
        },
      );

      const rowResults: RowResult[] = [...results];

      for (const [rowIndex, row] of rows.entries()) {
        // A tight sequential loop of Supabase Auth invite calls (for rows
        // that end up requesting a student account) can outrun the branded
        // SMTP relay's own send rate limit - observed directly on the
        // staff-import path (first couple of sends succeed, everything
        // after comes back "provider_rejected" within the same second). A
        // fixed gap between rows keeps a large import from self-inflicting
        // exactly the failures it's trying to avoid. 1s (not the original
        // 600ms) - see the identical comment in staff-bulk-import.ts for
        // why 600ms had no real safety margin.
        if (rowIndex > 0) {
          await step.sleep(`row-throttle-${row.rowNumber}`, "1s");
        }

        const outcome = await step.run(
          `create-student-row-${row.rowNumber}`,
          async () => {
            const supabase = createServiceRoleSupabaseClient();
            const { data, error } = await supabase.rpc(
              "create_student_record_for_import",
              {
                p_tenant_id: tenantId,
                p_tenant_slug: tenantSlug,
                p_actor_profile_id: actorProfileId,
                p_payload: {
                  first_name: row.firstName,
                  last_name: row.lastName,
                  admission_number: row.admissionNumber,
                  date_of_birth: row.dateOfBirth,
                  gender: row.gender,
                  academic_level_id: row.academicLevelId,
                  department_id: row.departmentId,
                },
              },
            );

            if (error) {
              if (
                error.message.includes(
                  "STUDENT_RECORD_DUPLICATE_ADMISSION_NUMBER",
                )
              ) {
                return {
                  outcome: "skipped_existing_admission_number" as const,
                };
              }
              return {
                outcome: "failed" as const,
                reason: error.message,
              };
            }

            const created = rpcRow(data);
            if (!created) {
              return {
                outcome: "failed" as const,
                reason: "Student record creation returned no id.",
              };
            }

            const decision = resolveStudentAccountDecision(
              studentAccountRequirement,
              row.requestAccount,
            );

            if (decision.kind === "reject") {
              return {
                outcome: "created_account_rejected" as const,
                reason: decision.reason,
              };
            }

            if (decision.kind === "skip") {
              return { outcome: "created" as const };
            }

            if (!row.accountEmail) {
              return {
                outcome: "created_account_failed" as const,
                reason:
                  "accountEmail is required when a student account will be created.",
              };
            }

            const delivery = await deliverStudentInvitation({
              actorProfileId,
              data: {
                tenantId,
                tenantSlug,
                studentId: created.id,
                email: row.accountEmail,
                displayName: `${row.firstName} ${row.lastName}`,
              },
            });

            if (delivery.ok) {
              const audited = await recordStudentInvitationAudit({
                tenantId,
                actorProfileId,
                studentId: created.id,
                delivery: delivery.data,
              });

              if (!audited) {
                return {
                  outcome: "created_account_failed" as const,
                  reason:
                    "Student account invitation state changed, but its audit event could not be recorded.",
                };
              }
            }

            if (delivery.ok && delivery.data.outcome === "confirmed") {
              return { outcome: "created_with_account" as const };
            }

            if (!delivery.ok) {
              return {
                outcome: "created_account_failed" as const,
                reason: delivery.error.message,
              };
            }

            return {
              outcome: "created_account_failed" as const,
              reason:
                delivery.data.outcome === "failed"
                  ? "The student account invitation email could not be sent."
                  : "The student account invitation outcome could not be confirmed. Retry from the student record.",
            };
          },
        );

        // Live-updating import-progress toast: writes an absolute "processed
        // through this row" value so a client polling this job can show real
        // per-row progress instead of a static "Processing..." message. A
        // separate step (unlike staff-bulk-import.ts's identical-purpose
        // write, which is folded into its own row step) - this callback
        // above has 6 separate return points, and duplicating an RPC call at
        // each would be error-prone; a small dedicated step after the row's
        // own step is simpler and no less durable (still idempotent via
        // greatest() in the RPC, so a retry of this step is harmless).
        await step.run(`progress-${row.rowNumber}`, async () => {
          const supabase = createServiceRoleSupabaseClient();
          await supabase.rpc("set_student_bulk_import_progress", {
            p_import_id: importId,
            p_rows_processed: rowIndex + 1,
          });
        });

        rowResults.push({
          rowNumber: row.rowNumber,
          admissionNumber: row.admissionNumber,
          displayName:
            [row.firstName, row.lastName].filter(Boolean).join(" ") ||
            undefined,
          accountEmail: row.accountEmail ?? undefined,
          outcome: outcome.outcome,
          reason: "reason" in outcome ? outcome.reason : undefined,
        });
      }

      await step.run("complete-batch", async () => {
        const createdCount = rowResults.filter((result) =>
          result.outcome.startsWith("created"),
        ).length;
        const accountsCreatedCount = rowResults.filter(
          (result) => result.outcome === "created_with_account",
        ).length;
        const skippedCount = rowResults.filter(
          (result) =>
            result.outcome === "skipped_duplicate_in_file" ||
            result.outcome === "skipped_existing_admission_number",
        ).length;
        const failedCount = rowResults.filter(
          (result) => result.outcome === "failed",
        ).length;

        const supabase = createServiceRoleSupabaseClient();
        await supabase.rpc("complete_student_bulk_import_job", {
          p_import_id: importId,
          p_status: "completed",
          p_total_rows: totalRows,
          p_created_count: createdCount,
          p_accounts_created_count: accountsCreatedCount,
          p_skipped_count: skippedCount,
          p_failed_count: failedCount,
          p_row_results: rowResults,
          p_retry: isRetry,
        });
      });
    } catch (error) {
      const reason =
        error instanceof Error
          ? error.message
          : "STUDENT_BULK_IMPORT_UNKNOWN_ERROR";
      const userFacingReason = userFacingStudentBulkImportFailureReason(reason);

      await step.run("complete-batch-failed", async () => {
        const supabase = createServiceRoleSupabaseClient();
        await supabase.rpc("complete_student_bulk_import_job", {
          p_import_id: importId,
          p_status: "failed",
          p_total_rows: 0,
          p_created_count: 0,
          p_accounts_created_count: 0,
          p_skipped_count: 0,
          p_failed_count: 1,
          p_row_results: [
            {
              rowNumber: 0,
              admissionNumber: null,
              outcome: "failed",
              reason: userFacingReason,
            },
          ],
          p_retry: isRetry,
        });
      });

      throw new NonRetriableError(reason);
    }
  },
);
