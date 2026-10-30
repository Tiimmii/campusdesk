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
import { deliverStaffInvitation } from "@/features/records/staff-invitation-service";

const STAFF_BULK_IMPORT_EVENT_NAME = "staff.bulk_import.requested";
const STAFF_BULK_IMPORT_CANCEL_EVENT_NAME = "staff.bulk_import.cancelled";

// Nothing in epics.md pins this exact number - it exists because an Inngest
// function has a real execution-time budget and every row triggers at least
// one Supabase Auth API call, not because any story asked for "500."
// Enforced at parse time in the Server Action before this function even
// runs, and re-checked here defensively in case the RPC's own
// total_rows was ever computed incorrectly.
export const STAFF_BULK_IMPORT_MAX_ROWS = 500;

type StaffBulkImportEventData = {
  importId: string;
  tenantId: string;
  tenantSlug: string;
  actorProfileId: string;
  filePath: string;
  fileName: string;
  // Present only for a retry run - limits row processing to exactly these
  // row numbers and tells complete_staff_bulk_import_job to merge the
  // result into the job's existing row_results instead of replacing it.
  retryRowNumbers?: number[];
  // Present when the browser preview/edit dialog already validated the
  // final row set (a user may have hand-corrected a few fields there) -
  // skips downloading/parsing filePath entirely and uses these directly,
  // so what the user reviewed is exactly what gets processed.
  overrideRows?: ParsedRow[];
  overrideResults?: RowResult[];
  // Decoupled from retryRowNumbers/overrideRows - either path can be a
  // retry, so this alone drives complete_staff_bulk_import_job's p_retry.
  isRetry?: boolean;
};

type RowOutcome =
  | "invited"
  | "skipped_duplicate_in_file"
  | "skipped_existing_member"
  | "failed";

export type RowResult = {
  rowNumber: number;
  email: string | null;
  displayName?: string;
  outcome: RowOutcome;
  reason?: string;
};

export type ParsedRow = {
  rowNumber: number;
  email: string;
  displayName: string;
  roleTemplateId: string;
};

// One entry per data row, valid or not, carrying the raw field values (not
// just a resolved roleTemplateId) so a preview UI can show and edit every
// row - not just the ones that already parsed cleanly.
export type StaffImportPreviewRow = {
  rowNumber: number;
  email: string;
  displayName: string;
  roleText: string;
  status: "valid" | "invalid" | "duplicate_in_file";
  reason?: string;
};

export async function triggerStaffBulkImport(data: StaffBulkImportEventData) {
  return inngest.send({
    name: STAFF_BULK_IMPORT_EVENT_NAME,
    data: buildEventEnvelope<StaffBulkImportEventData>(data, {
      tenantId: data.tenantId,
      actorUserId: data.actorProfileId,
      version: 1,
    }),
  });
}

// Sent by the "Cancel" Server Action. processStaffBulkImport's cancelOn
// config matches this against the triggering event by importId and stops
// the run - a best-effort signal, since a run that has already reached
// complete-batch will have finished before this arrives either way.
export async function cancelStaffBulkImportRun(
  importId: string,
  tenantId: string,
) {
  return inngest.send({
    name: STAFF_BULK_IMPORT_CANCEL_EVENT_NAME,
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
    const column = headers.get(name);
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
  // exceljs's own .d.ts declares `declare interface Buffer extends
  // ArrayBuffer {}` at module scope, which conflicts with @types/node's real
  // Buffer class (specifically the newer resizable-ArrayBuffer members) and
  // makes a genuine Node Buffer fail structural typing against exceljs's own
  // declared parameter type - a known issue in exceljs's shipped types, not
  // a real runtime incompatibility (xlsx.load only ever reads the buffer's
  // bytes). Route through an untyped call to sidestep the broken .d.ts
  // rather than fighting a library-owned type declaration.
  const load = workbook.xlsx.load.bind(workbook.xlsx) as (
    data: unknown,
  ) => Promise<Excel.Workbook>;
  await load(buffer);
  const worksheet = workbook.worksheets[0];
  if (!worksheet) {
    throw new Error("STAFF_BULK_IMPORT_NO_WORKSHEET");
  }
  return worksheet;
}

// Validates one already-extracted row against the current role catalog and
// the set of emails already seen earlier in the same file. Pure aside from
// mutating seenEmails (matching the original loop's within-file duplicate
// tracking) - reused by both the streaming worksheet parse below and the
// preview/confirm Server Actions re-validating a possibly hand-edited row.
export function validateStaffImportRow(
  raw: {
    rowNumber: number;
    email: string;
    displayName: string;
    roleText: string;
  },
  context: {
    roleOptions: { id: string; slug: string; display_name: string }[];
    seenEmails: Set<string>;
  },
): { row: StaffImportPreviewRow; parsed: ParsedRow | null } {
  const email = raw.email.trim().toLowerCase();
  const displayName = raw.displayName.trim();
  const roleText = raw.roleText.trim().toLowerCase();

  if (!email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
    return {
      row: {
        rowNumber: raw.rowNumber,
        email,
        displayName,
        roleText,
        status: "invalid",
        reason: "Missing or invalid email address.",
      },
      parsed: null,
    };
  }

  if (!displayName) {
    return {
      row: {
        rowNumber: raw.rowNumber,
        email,
        displayName,
        roleText,
        status: "invalid",
        reason: "Missing display name.",
      },
      parsed: null,
    };
  }

  const matchedRole = context.roleOptions.find(
    (role) =>
      role.slug.toLowerCase() === roleText ||
      role.display_name.toLowerCase() === roleText,
  );

  if (!matchedRole) {
    return {
      row: {
        rowNumber: raw.rowNumber,
        email,
        displayName,
        roleText,
        status: "invalid",
        reason: `Role "${roleText || "(blank)"}" does not match an assignable role.`,
      },
      parsed: null,
    };
  }

  if (context.seenEmails.has(email)) {
    return {
      row: {
        rowNumber: raw.rowNumber,
        email,
        displayName,
        roleText,
        status: "duplicate_in_file",
        reason:
          "Duplicate email within this file - only the first occurrence is imported.",
      },
      parsed: null,
    };
  }
  context.seenEmails.add(email);

  return {
    row: {
      rowNumber: raw.rowNumber,
      email,
      displayName,
      roleText,
      status: "valid",
    },
    parsed: {
      rowNumber: raw.rowNumber,
      email,
      displayName,
      roleTemplateId: matchedRole.id,
    },
  };
}

// Parses every data row independently - a malformed row never prevents any
// other row (before or after it) from being validated or invited. Rows that
// fail validation here never reach deliverStaffInvitation() at all.
export async function parseRows(
  buffer: Buffer,
  fileName: string,
  roleOptions: { id: string; slug: string; display_name: string }[],
): Promise<{
  rows: ParsedRow[];
  results: RowResult[];
  allRows: StaffImportPreviewRow[];
}> {
  const worksheet = await loadWorksheet(buffer, fileName);
  const headers = normalizedHeaders(worksheet);
  const emailColumn = headerColumn(headers, "email");
  const nameColumn = headerColumn(headers, "displayname", "name");
  const roleColumn = headerColumn(headers, "role");

  // Fail the whole job with one clear reason if a required column is
  // entirely missing, instead of silently producing a "failed" result for
  // every single row with the same misleading per-row reason (e.g. every
  // row reporting "Missing or invalid email address" when the real problem
  // is that the file has no "email" column at all).
  const missingHeaders = [
    !emailColumn ? "email" : null,
    !nameColumn ? "displayName (or name)" : null,
    !roleColumn ? "role" : null,
  ].filter((header): header is string => header !== null);
  if (missingHeaders.length > 0) {
    throw new Error(
      `STAFF_BULK_IMPORT_MISSING_COLUMNS: ${missingHeaders.join(", ")}`,
    );
  }

  const rows: ParsedRow[] = [];
  const results: RowResult[] = [];
  const allRows: StaffImportPreviewRow[] = [];
  const seenEmails = new Set<string>();

  const totalDataRows = worksheet.rowCount - 1;
  if (totalDataRows > STAFF_BULK_IMPORT_MAX_ROWS) {
    throw new Error("STAFF_BULK_IMPORT_TOO_MANY_ROWS");
  }

  worksheet.eachRow({ includeEmpty: false }, (row, rowNumber) => {
    if (rowNumber === 1) {
      return;
    }

    const raw = {
      rowNumber,
      email: emailColumn ? cellText(row.getCell(emailColumn).value) : "",
      displayName: nameColumn ? cellText(row.getCell(nameColumn).value) : "",
      roleText: roleColumn ? cellText(row.getCell(roleColumn).value) : "",
    };

    const { row: previewRow, parsed } = validateStaffImportRow(raw, {
      roleOptions,
      seenEmails,
    });
    allRows.push(previewRow);

    if (parsed) {
      rows.push(parsed);
      return;
    }

    results.push({
      rowNumber: previewRow.rowNumber,
      email: previewRow.email || null,
      displayName: previewRow.displayName || undefined,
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

  return { rows, results, allRows };
}

export const processStaffBulkImport = inngest.createFunction(
  {
    id: "process-staff-bulk-import",
    triggers: [{ event: STAFF_BULK_IMPORT_EVENT_NAME }],
    cancelOn: [
      {
        event: STAFF_BULK_IMPORT_CANCEL_EVENT_NAME,
        match: "data.data.importId",
      },
    ],
    // Account-scoped so this shares a lane with processStudentBulkImport -
    // both send invites through the same Resend SMTP relay, and the
    // in-job row throttle below only paces one job at a time. Without this,
    // a staff import and a student import running at the same moment (or
    // two admins importing at once) could interleave two invite sends
    // inside the same sub-second window and reproduce the original
    // provider_rejected failures the throttle was added to prevent.
    concurrency: {
      key: "'records-bulk-import-invite-relay'",
      limit: 1,
      scope: "account",
    },
  },
  async ({ event, step }) => {
    const envelope =
      event.data as InngestEventEnvelope<StaffBulkImportEventData>;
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

    // A top-level failure (download error, unparseable file, over the row
    // cap) must still resolve the job to a terminal 'failed' status with a
    // reason - not leave it stuck in 'queued'/'processing' forever, and not
    // let the Inngest function throw uncaught past this handler.
    try {
      await step.run("mark-processing", async () => {
        const supabase = createServiceRoleSupabaseClient();
        await supabase.rpc("mark_staff_bulk_import_processing", {
          p_import_id: importId,
        });
      });

      const { rows, results } = await step.run(
        "download-and-parse",
        async () => {
          // The browser preview/edit dialog already downloaded, parsed, and
          // (possibly) let the user hand-correct this exact row set server-
          // side via confirmStaffBulkImport - re-downloading/re-parsing the
          // file here would silently discard those edits.
          if (overrideRows) {
            return { rows: overrideRows, results: overrideResults ?? [] };
          }

          const supabase = createServiceRoleSupabaseClient();
          const { data: fileData, error: downloadError } =
            await supabase.storage.from("staff-imports").download(filePath);

          if (downloadError || !fileData) {
            throw new Error("STAFF_BULK_IMPORT_DOWNLOAD_FAILED");
          }

          const buffer = Buffer.from(await fileData.arrayBuffer());

          const { data: roleOptions } = await supabase
            .from("role_templates")
            .select("id, slug, display_name")
            .eq("template_scope", "tenant")
            .eq("is_assignable", true)
            .not("slug", "in", "(parent_guardian,student)");

          const parsed = await parseRows(buffer, fileName, roleOptions ?? []);
          if (!retryRowNumbers?.length) {
            return parsed;
          }

          const retrySet = new Set(retryRowNumbers);
          return {
            rows: parsed.rows.filter((row) => retrySet.has(row.rowNumber)),
            results: parsed.results.filter((result) =>
              retrySet.has(result.rowNumber),
            ),
          };
        },
      );

      const rowResults: RowResult[] = [...results];

      for (const [rowIndex, row] of rows.entries()) {
        // A tight sequential loop of Supabase Auth invite calls can outrun
        // the branded SMTP relay's own send rate limit (observed directly:
        // the first couple of invites in a batch succeeded, then every
        // subsequent one came back "provider_rejected" within the same
        // second) - a fixed gap between sends keeps a large import from
        // self-inflicting exactly the failures it's trying to avoid. 1s
        // (not the original 600ms) because Resend's commonly documented
        // default is ~2 req/s and 600ms sits right at that ceiling with no
        // margin - this halves throughput but leaves real headroom. Also
        // see the account-scoped concurrency lane above, which prevents a
        // second bulk-import job's sends from interleaving with this one.
        if (rowIndex > 0) {
          await step.sleep(`invite-throttle-${row.rowNumber}`, "1s");
        }

        const outcome = await step.run(
          `invite-row-${row.rowNumber}`,
          async () => {
            const delivery = await deliverStaffInvitation({
              actorProfileId,
              data: {
                tenantId,
                tenantSlug,
                email: row.email,
                displayName: row.displayName,
                roleTemplateId: row.roleTemplateId,
              },
            });

            let result: {
              outcome: "skipped_existing_member" | "failed" | "invited";
              reason?: string;
            };

            if (!delivery.ok) {
              result =
                delivery.error.code === "CONFLICT"
                  ? { outcome: "skipped_existing_member" }
                  : { outcome: "failed", reason: delivery.error.message };
            } else if (delivery.data.outcome === "confirmed") {
              // deliverStaffInvitation() always returns ok:true past the
              // claim step, even when the provider rejected the email or the
              // outcome was indeterminate (delivery.data.outcome carries the
              // real result) - checking delivery.ok alone would misreport a
              // failed or unconfirmed send as "invited".
              result = { outcome: "invited" };
            } else {
              result = {
                outcome: "failed",
                reason:
                  delivery.data.outcome === "failed"
                    ? "The invitation email could not be sent."
                    : "The invitation outcome could not be confirmed. Retry from the staff record.",
              };
            }

            // Live-updating import-progress toast: writes an absolute
            // "processed through this row" value so a client polling this
            // job can show real per-row progress instead of a static
            // "Processing..." message. Folded into this same step (not a
            // separate step.run) so it only ever executes once per row for
            // the life of this run, same durability guarantee as the
            // delivery call above.
            const supabase = createServiceRoleSupabaseClient();
            await supabase.rpc("set_staff_bulk_import_progress", {
              p_import_id: importId,
              p_rows_processed: rowIndex + 1,
            });

            return result;
          },
        );

        rowResults.push({
          rowNumber: row.rowNumber,
          email: row.email,
          displayName: row.displayName,
          outcome: outcome.outcome,
          reason: "reason" in outcome ? outcome.reason : undefined,
        });
      }

      await step.run("complete-batch", async () => {
        const invitedCount = rowResults.filter(
          (r) => r.outcome === "invited",
        ).length;
        const skippedCount = rowResults.filter(
          (r) =>
            r.outcome === "skipped_duplicate_in_file" ||
            r.outcome === "skipped_existing_member",
        ).length;
        const failedCount = rowResults.filter(
          (r) => r.outcome === "failed",
        ).length;

        const supabase = createServiceRoleSupabaseClient();
        await supabase.rpc("complete_staff_bulk_import_job", {
          p_import_id: importId,
          p_status: "completed",
          p_invited_count: invitedCount,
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
          : "STAFF_BULK_IMPORT_UNKNOWN_ERROR";

      await step.run("complete-batch-failed", async () => {
        const supabase = createServiceRoleSupabaseClient();
        await supabase.rpc("complete_staff_bulk_import_job", {
          p_import_id: importId,
          p_status: "failed",
          p_invited_count: 0,
          p_skipped_count: 0,
          p_failed_count: 0,
          p_row_results: [
            { rowNumber: 0, email: null, outcome: "failed", reason },
          ],
          p_retry: isRetry,
        });
      });

      // The job has already been recorded as terminally 'failed' above -
      // retrying the whole function from here would be wasted work at best
      // (re-downloading/re-parsing a file that will fail identically) and
      // wrong at worst (re-running already-succeeded step.run() calls is
      // safe due to Inngest's own step memoization, but there is no
      // scenario where retrying helps once this catch block has run).
      throw new NonRetriableError(reason);
    }
  },
);
