"use server";

import { requirePermission } from "@/lib/authorization/permissions";
import {
  attachDebugDetail,
  fail,
  ok,
  type ActionResult,
} from "@/lib/errors/action-result";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { exportTenantPaymentLedgerSchema } from "@/features/finance/export-ledger-schemas";

const PERMISSION_CODE = "finance.reports.read";
const MODULE_SLUG = "finance";

export type LedgerRow = {
  paymentId: string;
  receiptNumber: number;
  paymentDate: string;
  studentId: string;
  studentFirstName: string;
  studentLastName: string;
  categoryName: string;
  amount: number;
  source: "manual" | "online";
  correctsPaymentId: string | null;
  correctsReceiptNumber: number | null;
  note: string | null;
  reference: string | null;
};

type LedgerRawRow = {
  payment_id: string;
  receipt_number: number;
  payment_date: string;
  student_id: string;
  student_first_name: string;
  student_last_name: string;
  category_name: string;
  amount: number;
  source: "manual" | "online";
  corrects_payment_id: string | null;
  corrects_receipt_number: number | null;
  note: string | null;
  reference: string | null;
};

export type ExportTenantPaymentLedgerState = ActionResult<{
  rows: LedgerRow[];
}>;

// Story 11.6: both the CSV and PDF export buttons call this same Server
// Action and feed the exact same row set into their own writer (Scope
// Decision #7) - there is exactly one source of truth for what counts as
// "the ledger." export_tenant_payment_ledger is security definer (reads
// students/payment_categories bypassing the caller's own RLS, mirroring
// get_payment_receipt_detail's established fix), so this must go through
// a Server Action rather than a direct browser RPC call - the date-range
// params also need the same server-side validation every other Finance
// write path already gets.
export async function exportTenantPaymentLedger(
  input: unknown,
): Promise<ExportTenantPaymentLedgerState> {
  const parsed = exportTenantPaymentLedgerSchema.safeParse(input);
  if (!parsed.success) {
    return fail("VALIDATION_FAILED", "Check the highlighted fields.", {
      fieldErrors: parsed.error.flatten().fieldErrors,
    });
  }

  const permission = await requirePermission({
    tenantId: parsed.data.tenantId,
    permissionCode: PERMISSION_CODE,
    moduleSlug: MODULE_SLUG,
    allowSetupTenant: true,
  });
  if (!permission.ok) return permission;

  if (permission.data.actor.isPlatformActor) {
    return fail(
      "FORBIDDEN",
      "School tenant finance exports require a matching school tenant membership.",
    );
  }

  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc("export_tenant_payment_ledger", {
    p_tenant_id: parsed.data.tenantId,
    p_tenant_slug: parsed.data.tenantSlug,
    p_start_date: parsed.data.startDate ?? null,
    p_end_date: parsed.data.endDate ?? null,
  });

  if (error) {
    return attachDebugDetail(
      fail(
        "INTERNAL_ERROR",
        "Could not generate the ledger export. Try again.",
      ),
      error.message,
    );
  }

  const rows = ((data ?? []) as LedgerRawRow[]).map((row) => ({
    paymentId: row.payment_id,
    receiptNumber: row.receipt_number,
    paymentDate: row.payment_date,
    studentId: row.student_id,
    studentFirstName: row.student_first_name,
    studentLastName: row.student_last_name,
    categoryName: row.category_name,
    amount: row.amount,
    source: row.source,
    correctsPaymentId: row.corrects_payment_id,
    correctsReceiptNumber: row.corrects_receipt_number,
    note: row.note,
    reference: row.reference,
  }));

  return ok({ rows });
}
