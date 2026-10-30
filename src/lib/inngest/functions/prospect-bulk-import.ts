import "server-only";

import { Readable } from "node:stream";

import type { Worksheet } from "exceljs";
import Excel from "exceljs";
import { NonRetriableError } from "inngest";

import { inngest } from "@/lib/inngest/client";
import {
  buildEventEnvelope,
  type InngestEventEnvelope,
} from "@/lib/inngest/events";
import { createServiceRoleSupabaseClient } from "@/lib/supabase/service-role";

const PROSPECT_BULK_IMPORT_EVENT_NAME = "prospect.bulk_import.requested";
const PROSPECT_BULK_IMPORT_CANCEL_EVENT_NAME = "prospect.bulk_import.cancelled";

export const PROSPECT_BULK_IMPORT_MAX_ROWS = 500;

type ProspectBulkImportEventData = {
  importId: string;
  tenantId: string;
  tenantSlug: string;
  actorProfileId: string;
  filePath: string;
  fileName: string;
  // Present only for a retry run - limits row processing to exactly these
  // row numbers and tells complete_prospect_bulk_import_job to merge the
  // result into the job's existing row_results instead of replacing it.
  retryRowNumbers?: number[];
  // Present when the browser preview/edit dialog already validated the
  // final row set - skips downloading/parsing filePath entirely.
  overrideRows?: ParsedRow[];
  overrideResults?: RowResult[];
  isRetry?: boolean;
};

type RowOutcome =
  | "created"
  | "skipped_duplicate_in_file"
  | "skipped_existing_email"
  | "failed";

export type RowResult = {
  rowNumber: number;
  displayName?: string;
  email?: string;
  outcome: RowOutcome;
  reason?: string;
};

export type ParsedRow = {
  rowNumber: number;
  firstName: string;
  lastName: string;
  email: string | null;
  phone: string | null;
  dateOfBirth: string | null;
};

// One entry per data row, valid or not, carrying every raw field so a
// preview UI can show and edit every row - not just the ones that already
// parsed cleanly.
export type ProspectImportPreviewRow = {
  rowNumber: number;
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  dateOfBirth: string;
  status: "valid" | "invalid" | "duplicate_in_file";
  reason?: string;
};

type ProspectRpcRow = { id: string };

export async function triggerProspectBulkImport(
  data: ProspectBulkImportEventData,
) {
  return inngest.send({
    name: PROSPECT_BULK_IMPORT_EVENT_NAME,
    data: buildEventEnvelope<ProspectBulkImportEventData>(data, {
      tenantId: data.tenantId,
      actorUserId: data.actorProfileId,
      version: 1,
    }),
  });
}

// Sent by the "Cancel" Server Action. processProspectBulkImport's cancelOn
// config matches this against the triggering event by importId and stops
// the run - a best-effort signal.
export async function cancelProspectBulkImportRun(
  importId: string,
  tenantId: string,
) {
  return inngest.send({
    name: PROSPECT_BULK_IMPORT_CANCEL_EVENT_NAME,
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
    throw new Error("PROSPECT_BULK_IMPORT_NO_WORKSHEET");
  }
  return worksheet;
}

function isIsoDate(value: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(value);
}

function isValidEmail(value: string) {
  return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(value);
}

function userFacingProspectBulkImportFailureReason(reason: string) {
  if (reason.includes("PROSPECT_BULK_IMPORT_DOWNLOAD_FAILED")) {
    return "The uploaded file could not be downloaded. Upload it again and retry the import.";
  }

  if (reason.includes("PROSPECT_BULK_IMPORT_NO_WORKSHEET")) {
    return "The workbook does not contain a readable worksheet.";
  }

  if (reason.includes("PROSPECT_BULK_IMPORT_MISSING_COLUMNS")) {
    return reason.replace(
      "PROSPECT_BULK_IMPORT_MISSING_COLUMNS:",
      "The workbook is missing required columns:",
    );
  }

  if (reason.includes("PROSPECT_BULK_IMPORT_TOO_MANY_ROWS")) {
    return `The workbook has more than ${PROSPECT_BULK_IMPORT_MAX_ROWS} prospect rows. Split it into smaller files and retry.`;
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

  return "The prospect import could not be processed. Check that the file is a valid .xlsx or .csv import template and retry.";
}

// Validates one already-extracted row against the set of emails/names
// already seen earlier in the same file. Prospects have no natural unique
// identifier at the DB level (unlike students' admission number), so
// within-file duplicate detection uses email when present, falling back to
// a same-name warning (not an auto-skip) when it isn't - a shared name
// alone isn't a reliable-enough signal to drop a row automatically.
export function validateProspectImportRow(
  raw: {
    rowNumber: number;
    firstName: string;
    lastName: string;
    email: string;
    phone: string;
    dateOfBirth: string;
  },
  context: {
    seenEmails: Set<string>;
    seenNamesWithoutEmail: Map<string, number>;
  },
): { row: ProspectImportPreviewRow; parsed: ParsedRow | null } {
  const firstName = raw.firstName.trim();
  const lastName = raw.lastName.trim();
  const email = raw.email.trim().toLowerCase();
  const phone = raw.phone.trim();
  const dateOfBirth = raw.dateOfBirth.trim();

  const base = {
    rowNumber: raw.rowNumber,
    firstName,
    lastName,
    email,
    phone,
    dateOfBirth,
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

  if (email && !isValidEmail(email)) {
    return {
      row: { ...base, status: "invalid", reason: "email is not valid." },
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

  if (email && context.seenEmails.has(email)) {
    return {
      row: {
        ...base,
        status: "duplicate_in_file",
        reason:
          "Duplicate email within this file - only the first occurrence is imported.",
      },
      parsed: null,
    };
  }
  if (email) {
    context.seenEmails.add(email);
  }

  let nameWarning: string | undefined;
  if (!email) {
    const nameKey = `${firstName.toLowerCase()}|${lastName.toLowerCase()}`;
    const firstSeenRow = context.seenNamesWithoutEmail.get(nameKey);
    if (firstSeenRow) {
      nameWarning = `Same name as row ${firstSeenRow}, and neither has an email to confirm they're different people - check before importing.`;
    } else {
      context.seenNamesWithoutEmail.set(nameKey, raw.rowNumber);
    }
  }

  return {
    row: { ...base, status: "valid", reason: nameWarning },
    parsed: {
      rowNumber: raw.rowNumber,
      firstName,
      lastName,
      email: email || null,
      phone: phone || null,
      dateOfBirth: dateOfBirth || null,
    },
  };
}

export async function parseProspectRows(
  buffer: Buffer,
  fileName: string,
): Promise<{
  rows: ParsedRow[];
  results: RowResult[];
  allRows: ProspectImportPreviewRow[];
  totalRows: number;
}> {
  const worksheet = await loadWorksheet(buffer, fileName);
  const headers = normalizedHeaders(worksheet);

  const firstNameColumn = headerColumn(headers, "firstname", "first name");
  const lastNameColumn = headerColumn(headers, "lastname", "last name");
  const emailColumn = headerColumn(headers, "email");
  const phoneColumn = headerColumn(headers, "phone");
  const dateOfBirthColumn = headerColumn(
    headers,
    "dateofbirth",
    "date of birth",
  );

  const missingHeaders = [
    !firstNameColumn ? "firstName" : null,
    !lastNameColumn ? "lastName" : null,
  ].filter((header): header is string => header !== null);
  if (missingHeaders.length > 0) {
    throw new Error(
      `PROSPECT_BULK_IMPORT_MISSING_COLUMNS: ${missingHeaders.join(", ")}`,
    );
  }

  const totalDataRows = worksheet.rowCount - 1;
  if (totalDataRows > PROSPECT_BULK_IMPORT_MAX_ROWS) {
    throw new Error("PROSPECT_BULK_IMPORT_TOO_MANY_ROWS");
  }

  const rows: ParsedRow[] = [];
  const results: RowResult[] = [];
  const allRows: ProspectImportPreviewRow[] = [];
  const seenEmails = new Set<string>();
  const seenNamesWithoutEmail = new Map<string, number>();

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
      email: emailColumn ? cellText(row.getCell(emailColumn).value) : "",
      phone: phoneColumn ? cellText(row.getCell(phoneColumn).value) : "",
      dateOfBirth: dateOfBirthColumn
        ? cellText(row.getCell(dateOfBirthColumn).value)
        : "",
    };

    const { row: previewRow, parsed } = validateProspectImportRow(raw, {
      seenEmails,
      seenNamesWithoutEmail,
    });
    allRows.push(previewRow);

    if (parsed) {
      rows.push(parsed);
      return;
    }

    results.push({
      rowNumber: previewRow.rowNumber,
      displayName:
        [previewRow.firstName, previewRow.lastName].filter(Boolean).join(" ") ||
        undefined,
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
  });

  return { rows, results, allRows, totalRows: totalDataRows };
}

function rpcRow(data: unknown): ProspectRpcRow | null {
  const row = Array.isArray(data) ? data[0] : data;
  if (row && typeof (row as ProspectRpcRow).id === "string") {
    return row as ProspectRpcRow;
  }
  return null;
}

export const processProspectBulkImport = inngest.createFunction(
  {
    id: "process-prospect-bulk-import",
    triggers: [{ event: PROSPECT_BULK_IMPORT_EVENT_NAME }],
    cancelOn: [
      {
        event: PROSPECT_BULK_IMPORT_CANCEL_EVENT_NAME,
        match: "data.data.importId",
      },
    ],
  },
  async ({ event, step }) => {
    const envelope =
      event.data as InngestEventEnvelope<ProspectBulkImportEventData>;
    const {
      importId,
      tenantId,
      tenantSlug,
      actorProfileId,
      filePath,
      fileName,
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
        await supabase.rpc("mark_prospect_bulk_import_processing", {
          p_import_id: importId,
        });
      });

      const { rows, results, totalRows } = await step.run(
        "download-and-parse",
        async () => {
          if (overrideRows) {
            return {
              rows: overrideRows,
              results: overrideResults ?? [],
              totalRows: overrideRows.length + (overrideResults ?? []).length,
            };
          }

          const supabase = createServiceRoleSupabaseClient();
          const { data: fileData, error: downloadError } =
            await supabase.storage.from("prospect-imports").download(filePath);

          if (downloadError || !fileData) {
            throw new Error("PROSPECT_BULK_IMPORT_DOWNLOAD_FAILED");
          }

          const buffer = Buffer.from(await fileData.arrayBuffer());
          const parsed = await parseProspectRows(buffer, fileName);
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

      // No invitations/accounts here (prospects don't log in), so unlike
      // staff/student bulk import there is no external-API rate limit to
      // pace against - a straight loop of RPC calls is fine.
      for (const row of rows) {
        const outcome = await step.run(
          `create-prospect-row-${row.rowNumber}`,
          async () => {
            const supabase = createServiceRoleSupabaseClient();
            const { data, error } = await supabase.rpc(
              "create_prospect_record_for_import",
              {
                p_tenant_id: tenantId,
                p_tenant_slug: tenantSlug,
                p_actor_profile_id: actorProfileId,
                p_payload: {
                  first_name: row.firstName,
                  last_name: row.lastName,
                  email: row.email,
                  phone: row.phone,
                  date_of_birth: row.dateOfBirth,
                },
              },
            );

            if (error) {
              if (error.message.includes("PROSPECT_RECORD_DUPLICATE_EMAIL")) {
                return { outcome: "skipped_existing_email" as const };
              }
              return { outcome: "failed" as const, reason: error.message };
            }

            const created = rpcRow(data);
            if (!created) {
              return {
                outcome: "failed" as const,
                reason: "Prospect record creation returned no id.",
              };
            }

            return { outcome: "created" as const };
          },
        );

        rowResults.push({
          rowNumber: row.rowNumber,
          displayName:
            [row.firstName, row.lastName].filter(Boolean).join(" ") ||
            undefined,
          email: row.email ?? undefined,
          outcome: outcome.outcome,
          reason: "reason" in outcome ? outcome.reason : undefined,
        });
      }

      await step.run("complete-batch", async () => {
        const createdCount = rowResults.filter(
          (result) => result.outcome === "created",
        ).length;
        const skippedCount = rowResults.filter(
          (result) =>
            result.outcome === "skipped_duplicate_in_file" ||
            result.outcome === "skipped_existing_email",
        ).length;
        const failedCount = rowResults.filter(
          (result) => result.outcome === "failed",
        ).length;

        const supabase = createServiceRoleSupabaseClient();
        await supabase.rpc("complete_prospect_bulk_import_job", {
          p_import_id: importId,
          p_status: "completed",
          p_total_rows: totalRows,
          p_created_count: createdCount,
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
          : "PROSPECT_BULK_IMPORT_UNKNOWN_ERROR";
      const userFacingReason =
        userFacingProspectBulkImportFailureReason(reason);

      await step.run("complete-batch-failed", async () => {
        const supabase = createServiceRoleSupabaseClient();
        await supabase.rpc("complete_prospect_bulk_import_job", {
          p_import_id: importId,
          p_status: "failed",
          p_total_rows: 0,
          p_created_count: 0,
          p_skipped_count: 0,
          p_failed_count: 1,
          p_row_results: [
            {
              rowNumber: 0,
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
