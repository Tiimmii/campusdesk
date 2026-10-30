"use server";

import { revalidatePath } from "next/cache";

import { requirePermission } from "@/lib/authorization/permissions";
import {
  attachDebugDetail,
  fail,
  ok,
  type ActionResult,
} from "@/lib/errors/action-result";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { triggerPendingNotificationEmails } from "@/features/notifications/trigger";
import {
  correctPaymentSchema,
  recordPaymentSchema,
  refundPaymentSchema,
} from "@/features/finance/payment-schemas";

const PERMISSION_CODE_RECORD = "finance.payments.record";
const PERMISSION_CODE_CORRECT = "finance.payments.correct";
const MODULE_SLUG = "finance";

type PaymentActionData = { id: string };
export type PaymentActionState = ActionResult<PaymentActionData>;

type PaymentRpcRow = { id: string };

function balancesPath(tenantSlug: string) {
  return `/${tenantSlug}/finance/balances`;
}

function rpcRow(data: unknown): PaymentRpcRow | null {
  const row = Array.isArray(data) ? data[0] : data;
  if (row && typeof (row as PaymentRpcRow).id === "string") {
    return row as PaymentRpcRow;
  }
  return null;
}

async function authorizeMutation(tenantId: string, permissionCode: string) {
  const permission = await requirePermission({
    tenantId,
    permissionCode,
    moduleSlug: MODULE_SLUG,
    allowSetupTenant: true,
  });

  if (!permission.ok) {
    return permission;
  }

  if (permission.data.actor.isPlatformActor) {
    return fail(
      "FORBIDDEN",
      "This action requires a matching school tenant membership.",
    );
  }

  return permission;
}

function validationFailure(
  fieldErrors: Record<string, string[]>,
): PaymentActionState {
  return fail("VALIDATION_FAILED", "Check the highlighted fields.", {
    fieldErrors,
  });
}

function mapPaymentRpcError(message: string): PaymentActionState {
  if (message.includes("FINANCE_PAYMENT_INVALID_AMOUNT")) {
    return fail(
      "VALIDATION_FAILED",
      "Enter a valid amount greater than zero.",
      { fieldErrors: { amount: ["Enter a valid amount greater than zero."] } },
    );
  }
  if (message.includes("FINANCE_PAYMENT_INVALID_STUDENT")) {
    return fail("VALIDATION_FAILED", "Choose a valid student.", {
      fieldErrors: { studentId: ["Choose a valid student."] },
    });
  }
  if (message.includes("FINANCE_PAYMENT_INVALID_CATEGORY")) {
    return fail(
      "VALIDATION_FAILED",
      "Choose a valid, active payment category.",
      {
        fieldErrors: {
          paymentCategoryId: ["Choose a valid, active payment category."],
        },
      },
    );
  }
  if (message.includes("FINANCE_PAYMENT_INVALID_DATE")) {
    return fail("VALIDATION_FAILED", "Choose a valid payment date.", {
      fieldErrors: {
        paymentDate: ["The payment date can't be in the future."],
      },
    });
  }
  if (message.includes("FINANCE_PAYMENT_IDEMPOTENCY_KEY_REUSED")) {
    return fail(
      "PAYMENT_IDEMPOTENCY_KEY_REUSED",
      "This form was already submitted with different details. Close this dialog and try again.",
    );
  }
  if (message.includes("FINANCE_PAYMENT_NOT_FOUND")) {
    return fail("VALIDATION_FAILED", "Choose a valid payment.", {
      fieldErrors: { paymentId: ["Choose a valid payment."] },
    });
  }
  if (message.includes("FINANCE_PAYMENT_CANNOT_CORRECT_A_CORRECTION")) {
    return fail(
      "VALIDATION_FAILED",
      "This is already a correction entry and can't be corrected again.",
    );
  }
  if (message.includes("FINANCE_PAYMENT_CORRECTION_INVALID_AMOUNT")) {
    return fail("VALIDATION_FAILED", "Enter a non-zero adjustment amount.", {
      fieldErrors: {
        adjustmentAmount: ["Enter a non-zero adjustment amount."],
      },
    });
  }
  if (message.includes("FINANCE_PAYMENT_CORRECTION_REASON_REQUIRED")) {
    return fail("VALIDATION_FAILED", "Enter a reason for this correction.", {
      fieldErrors: { reason: ["Enter a reason for this correction."] },
    });
  }
  if (message.includes("FINANCE_REFUND_IDEMPOTENCY_KEY_REUSED")) {
    return fail(
      "PAYMENT_IDEMPOTENCY_KEY_REUSED",
      "This form was already submitted with different details. Close this dialog and try again.",
    );
  }
  if (message.includes("FINANCE_REFUND_INVALID_AMOUNT")) {
    return fail(
      "VALIDATION_FAILED",
      "Enter a refund amount greater than zero.",
      {
        fieldErrors: {
          refundAmount: ["Enter a refund amount greater than zero."],
        },
      },
    );
  }
  if (message.includes("FINANCE_REFUND_EXCEEDS_PAYMENT_AMOUNT")) {
    return fail(
      "VALIDATION_FAILED",
      "This is more than what's left of the original payment.",
      {
        fieldErrors: {
          refundAmount: [
            "This is more than what's left of the original payment.",
          ],
        },
      },
    );
  }
  if (message.includes("FINANCE_REFUND_REASON_REQUIRED")) {
    return fail("VALIDATION_FAILED", "Enter a reason for this refund.", {
      fieldErrors: { reason: ["Enter a reason for this refund."] },
    });
  }
  if (
    message.includes("FINANCE_TENANT_SUSPENDED") ||
    message.includes("FINANCE_TENANT_NOT_ACTIVE")
  ) {
    return fail(
      "TENANT_NOT_ACTIVE",
      "This workspace is unavailable for edits right now.",
    );
  }
  if (message.includes("FINANCE_MODULE_DISABLED")) {
    return fail("MODULE_DISABLED", "Finance is not enabled for this tenant.");
  }
  if (
    message.includes("FINANCE_FORBIDDEN") ||
    message.includes("FINANCE_PROFILE_REQUIRED")
  ) {
    return fail(
      "FORBIDDEN",
      "This action requires a matching school tenant membership.",
    );
  }
  if (message.includes("FINANCE_AUDIT_MODULE_NOT_FOUND")) {
    return fail(
      "AUDIT_WRITE_FAILED",
      "The payment was not saved because the audit module could not be resolved.",
    );
  }
  return fail("INTERNAL_ERROR", "The payment could not be saved.");
}

function formValue(formData: FormData, key: string) {
  return formData.get(key);
}

export async function recordPayment(
  _previousState: PaymentActionState,
  formData: FormData,
): Promise<PaymentActionState> {
  const parsed = recordPaymentSchema.safeParse({
    tenantId: formValue(formData, "tenantId"),
    tenantSlug: formValue(formData, "tenantSlug"),
    studentId: formValue(formData, "studentId"),
    paymentCategoryId: formValue(formData, "paymentCategoryId"),
    amount: formValue(formData, "amount"),
    paymentDate: formValue(formData, "paymentDate"),
    reference: formValue(formData, "reference"),
    note: formValue(formData, "note"),
    idempotencyKey: formValue(formData, "idempotencyKey"),
  });
  if (!parsed.success)
    return validationFailure(parsed.error.flatten().fieldErrors);

  const permission = await authorizeMutation(
    parsed.data.tenantId,
    PERMISSION_CODE_RECORD,
  );
  if (!permission.ok) return permission;

  const supabase = await createServerSupabaseClient();

  let data: unknown;
  let error: { message: string } | null;
  try {
    const result = await supabase.rpc("record_payment", {
      p_tenant_id: parsed.data.tenantId,
      p_tenant_slug: parsed.data.tenantSlug,
      p_idempotency_key: parsed.data.idempotencyKey,
      p_payload: {
        student_id: parsed.data.studentId,
        payment_category_id: parsed.data.paymentCategoryId,
        amount: parsed.data.amount,
        payment_date: parsed.data.paymentDate,
        reference: parsed.data.reference ?? null,
        note: parsed.data.note ?? null,
      },
    });
    data = result.data;
    error = result.error;
  } catch {
    // Defensive wrapper for a genuine transport-level failure (the promise
    // rejecting rather than resolving with a structured { error } result) -
    // the outcome is genuinely unknown, not a definite failure, so this
    // must not be conflated with a normal validation/authorization error.
    return fail(
      "PAYMENT_OUTCOME_UNKNOWN",
      "We couldn't confirm this payment was recorded — check the balance before retrying.",
    );
  }

  if (error)
    return attachDebugDetail(mapPaymentRpcError(error.message), error.message);

  const row = rpcRow(data);
  if (!row) return fail("INTERNAL_ERROR", "The payment could not be saved.");

  // s14-4: record_payment (000139) already created every linked guardian's
  // in-app notification row inside its own transaction - this just finds
  // and sends the email half.
  await triggerPendingNotificationEmails(
    supabase,
    parsed.data.tenantId,
    "payment",
    row.id,
  );

  revalidatePath(balancesPath(parsed.data.tenantSlug));
  return ok({ id: row.id }, "Payment recorded.");
}

export async function correctPayment(
  _previousState: PaymentActionState,
  formData: FormData,
): Promise<PaymentActionState> {
  const parsed = correctPaymentSchema.safeParse({
    tenantId: formValue(formData, "tenantId"),
    tenantSlug: formValue(formData, "tenantSlug"),
    paymentId: formValue(formData, "paymentId"),
    adjustmentAmount: formValue(formData, "adjustmentAmount"),
    reason: formValue(formData, "reason"),
    idempotencyKey: formValue(formData, "idempotencyKey"),
  });
  if (!parsed.success)
    return validationFailure(parsed.error.flatten().fieldErrors);

  const permission = await authorizeMutation(
    parsed.data.tenantId,
    PERMISSION_CODE_CORRECT,
  );
  if (!permission.ok) return permission;

  const supabase = await createServerSupabaseClient();

  let data: unknown;
  let error: { message: string } | null;
  try {
    const result = await supabase.rpc("correct_payment", {
      p_tenant_id: parsed.data.tenantId,
      p_tenant_slug: parsed.data.tenantSlug,
      p_idempotency_key: parsed.data.idempotencyKey,
      p_payment_id: parsed.data.paymentId,
      p_adjustment_amount: parsed.data.adjustmentAmount,
      p_reason: parsed.data.reason,
    });
    data = result.data;
    error = result.error;
  } catch {
    // Same ambiguous-network-outcome risk as recordPayment - the RPC call
    // itself may have thrown after the insert actually committed.
    return fail(
      "PAYMENT_OUTCOME_UNKNOWN",
      "We couldn't confirm this correction was recorded — check the balance before retrying.",
    );
  }

  if (error)
    return attachDebugDetail(mapPaymentRpcError(error.message), error.message);

  const row = rpcRow(data);
  if (!row) return fail("INTERNAL_ERROR", "The correction could not be saved.");

  revalidatePath(balancesPath(parsed.data.tenantSlug));
  return ok({ id: row.id }, "Correction recorded.");
}

// Story 11.5: an administrative record only - refund_payment never calls
// Paystack or moves any real money (architecture.md Section 5.1). Reuses
// PERMISSION_CODE_CORRECT: refunding is the same class of privileged
// action as correcting a payment's effective amount after the fact.
export async function refundPayment(
  _previousState: PaymentActionState,
  formData: FormData,
): Promise<PaymentActionState> {
  const parsed = refundPaymentSchema.safeParse({
    tenantId: formValue(formData, "tenantId"),
    tenantSlug: formValue(formData, "tenantSlug"),
    paymentId: formValue(formData, "paymentId"),
    refundAmount: formValue(formData, "refundAmount"),
    reason: formValue(formData, "reason"),
    idempotencyKey: formValue(formData, "idempotencyKey"),
  });
  if (!parsed.success)
    return validationFailure(parsed.error.flatten().fieldErrors);

  const permission = await authorizeMutation(
    parsed.data.tenantId,
    PERMISSION_CODE_CORRECT,
  );
  if (!permission.ok) return permission;

  const supabase = await createServerSupabaseClient();

  let data: unknown;
  let error: { message: string } | null;
  try {
    const result = await supabase.rpc("refund_payment", {
      p_tenant_id: parsed.data.tenantId,
      p_tenant_slug: parsed.data.tenantSlug,
      p_idempotency_key: parsed.data.idempotencyKey,
      p_payment_id: parsed.data.paymentId,
      p_refund_amount: parsed.data.refundAmount,
      p_reason: parsed.data.reason,
    });
    data = result.data;
    error = result.error;
  } catch {
    // Same ambiguous-network-outcome risk as recordPayment/correctPayment -
    // the RPC call itself may have thrown after the insert actually
    // committed.
    return fail(
      "PAYMENT_OUTCOME_UNKNOWN",
      "We couldn't confirm this refund was recorded — check the balance before retrying.",
    );
  }

  if (error)
    return attachDebugDetail(mapPaymentRpcError(error.message), error.message);

  const row = rpcRow(data);
  if (!row) return fail("INTERNAL_ERROR", "The refund could not be saved.");

  revalidatePath(balancesPath(parsed.data.tenantSlug));
  return ok({ id: row.id }, "Refund recorded.");
}
