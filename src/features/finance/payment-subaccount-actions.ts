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
import {
  resolvePaymentSubaccountAccountSchema,
  submitPaymentSubaccountSchema,
} from "@/features/finance/payment-subaccount-schemas";

const PERMISSION_CODE = "finance.subaccount.manage";
const MODULE_SLUG = "finance";

// Paystack's own Create Subaccount API requires *some* percentage_charge
// value - this is not Story 11.2's actual commission concept (see this
// story's Dev Notes), just a required field this story sends a safe
// placeholder for.
const PLACEHOLDER_PERCENTAGE_CHARGE = 0;

type PaymentSubaccountActionData = { subaccountId: string; status: string };
export type PaymentSubaccountActionState =
  ActionResult<PaymentSubaccountActionData>;

type ResolveAccountActionData = { accountName: string };
export type ResolveAccountActionState = ActionResult<ResolveAccountActionData>;

type InitiateRpcRow = { subaccount_id: string; status: string };

type PaystackFunctionResponse<T> =
  | { ok: true; data: T; message?: string; requestId: string }
  | {
      ok: false;
      error: { code: string; message: string; details?: unknown };
      requestId: string;
    };

function paymentSettingsPath(tenantSlug: string) {
  return `/${tenantSlug}/finance/payment-settings`;
}

async function authorizeMutation(tenantId: string) {
  const permission = await requirePermission({
    tenantId,
    permissionCode: PERMISSION_CODE,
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

// Code review fix: a .strict() schema's "unrecognized key" violation has no
// field path, so Zod reports it under `formErrors`, not `fieldErrors` -
// passing an empty-but-truthy fieldErrors object through would previously
// suppress both the per-field messages AND the form's own generic fallback
// (which only rendered when fieldErrors was absent entirely), leaving the
// user with no visible error at all.
function validationFailure(flattened: {
  fieldErrors: Record<string, string[]>;
  formErrors: string[];
}): ActionResult<never> {
  if (Object.keys(flattened.fieldErrors).length === 0) {
    return fail(
      "VALIDATION_FAILED",
      flattened.formErrors[0] ?? "Check your submission and try again.",
    );
  }
  return fail("VALIDATION_FAILED", "Check the highlighted fields.", {
    fieldErrors: flattened.fieldErrors,
  });
}

function mapPaymentSubaccountRpcError(message: string): ActionResult<never> {
  if (message.includes("PAYMENT_SUBACCOUNT_ALREADY_VERIFIED")) {
    return fail(
      "PAYMENT_SUBACCOUNT_ALREADY_VERIFIED",
      "This school's bank account is already verified.",
    );
  }
  if (message.includes("PAYMENT_SUBACCOUNT_BUSINESS_NAME_REQUIRED")) {
    return fail("VALIDATION_FAILED", "Enter your school's business name.", {
      fieldErrors: { businessName: ["Enter your school's business name."] },
    });
  }
  if (message.includes("PAYMENT_SUBACCOUNT_INVALID_BANK")) {
    return fail("VALIDATION_FAILED", "Choose a valid bank.", {
      fieldErrors: { settlementBankCode: ["Choose a valid bank."] },
    });
  }
  if (message.includes("PAYMENT_SUBACCOUNT_INVALID_ACCOUNT_NUMBER")) {
    return fail("VALIDATION_FAILED", "Enter a valid account number.", {
      fieldErrors: { accountNumber: ["Enter a valid account number."] },
    });
  }
  if (message.includes("PAYMENT_SUBACCOUNT_INVALID_PERCENTAGE_CHARGE")) {
    return fail("VALIDATION_FAILED", "This could not be saved.");
  }
  if (
    message.includes(
      "PAYMENT_SUBACCOUNT_OUTCOME_UNKNOWN_MANUAL_REVIEW_REQUIRED",
    )
  ) {
    return fail(
      "PAYMENT_SUBACCOUNT_OUTCOME_UNKNOWN",
      "We couldn't confirm what happened with your last submission — contact support before retrying, since your bank account may already have been saved.",
    );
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
      "This could not be saved because the audit module could not be resolved.",
    );
  }
  return fail("INTERNAL_ERROR", "This could not be saved.");
}

function rpcInitiateRow(data: unknown): InitiateRpcRow | null {
  const row = Array.isArray(data) ? data[0] : data;
  if (
    row &&
    typeof (row as InitiateRpcRow).subaccount_id === "string" &&
    typeof (row as InitiateRpcRow).status === "string"
  ) {
    return row as InitiateRpcRow;
  }
  return null;
}

function formValue(formData: FormData, key: string) {
  return formData.get(key);
}

export type PaystackBank = { code: string; name: string };

// Called server-side by the onboarding page itself (not a form action) to
// populate the bank <select> - never a free-text bank-code input (Subtask
// 3.2). Returns an empty list on failure rather than throwing; the page
// degrades to a disabled picker with an explanatory message instead of
// taking the whole page down over a transient Paystack/Edge Function issue.
export async function listPaymentSubaccountBanks(
  tenantId: string,
): Promise<PaystackBank[]> {
  const permission = await authorizeMutation(tenantId);
  if (!permission.ok) return [];

  const supabase = await createServerSupabaseClient();

  try {
    const { data, error } = await supabase.functions.invoke<
      PaystackFunctionResponse<PaystackBank[]>
    >("paystack", { body: { action: "list-banks" } });

    if (error || !data || !data.ok) {
      console.error(
        "[payment-subaccount] list-banks failed:",
        error ?? (data && !data.ok ? data.error : "no data"),
      );
      return [];
    }
    return data.data;
  } catch (error) {
    console.error("[payment-subaccount] list-banks unreachable:", error);
    return [];
  }
}

// Preview-only: called from the onboarding form before the real submission,
// so the School Administrator can see the resolved account_name and confirm
// it matches their school before a subaccount is ever created (a fraud/typo
// safety net - Paystack resolving to "JOHN DOE" when they expected
// "GREENFIELD ACADEMY LTD" should be visibly surfaced first). Does not touch
// the database - the real submission (below) independently re-resolves the
// account server-side rather than trusting this preview's result, and is
// the only path that actually creates or updates a payment_subaccounts row.
export async function resolvePaymentSubaccountAccount(
  input: unknown,
): Promise<ResolveAccountActionState> {
  const parsed = resolvePaymentSubaccountAccountSchema.safeParse(input);
  if (!parsed.success) return validationFailure(parsed.error.flatten());

  const permission = await authorizeMutation(parsed.data.tenantId);
  if (!permission.ok) return permission;

  const supabase = await createServerSupabaseClient();

  try {
    const { data, error } = await supabase.functions.invoke<
      PaystackFunctionResponse<ResolveAccountActionData>
    >("paystack", {
      body: {
        action: "resolve-account",
        accountNumber: parsed.data.accountNumber,
        bankCode: parsed.data.settlementBankCode,
      },
    });

    if (error || !data) {
      return fail(
        "PAYSTACK_UNREACHABLE",
        "Could not verify this account right now.",
      );
    }
    if (!data.ok) {
      return fail(
        "PAYSTACK_RESOLVE_ACCOUNT_FAILED",
        data.error.message || "Could not resolve this account number.",
      );
    }

    return ok(data.data);
  } catch {
    return fail(
      "PAYSTACK_UNREACHABLE",
      "Could not verify this account right now.",
    );
  }
}

export async function submitPaymentSubaccount(
  _previousState: PaymentSubaccountActionState,
  formData: FormData,
): Promise<PaymentSubaccountActionState> {
  const parsed = submitPaymentSubaccountSchema.safeParse({
    tenantId: formValue(formData, "tenantId"),
    tenantSlug: formValue(formData, "tenantSlug"),
    businessName: formValue(formData, "businessName"),
    settlementBankCode: formValue(formData, "settlementBankCode"),
    accountNumber: formValue(formData, "accountNumber"),
    idempotencyKey: formValue(formData, "idempotencyKey"),
  });
  if (!parsed.success) return validationFailure(parsed.error.flatten());

  const permission = await authorizeMutation(parsed.data.tenantId);
  if (!permission.ok) return permission;

  // Code review fix: settlement_bank_name is derived server-side from the
  // trusted bank list, keyed by settlement_bank_code - never trusted from a
  // client-submitted value, which had no cross-check against the code.
  const banks = await listPaymentSubaccountBanks(parsed.data.tenantId);
  const selectedBank = banks.find(
    (bank) => bank.code === parsed.data.settlementBankCode,
  );
  if (!selectedBank) {
    return fail("VALIDATION_FAILED", "Choose a valid bank.", {
      fieldErrors: { settlementBankCode: ["Choose a valid bank."] },
    });
  }

  const supabase = await createServerSupabaseClient();
  const path = paymentSettingsPath(parsed.data.tenantSlug);

  let initiateData: unknown;
  let initiateError: { message: string } | null;
  try {
    const result = await supabase.rpc("initiate_payment_subaccount", {
      p_tenant_id: parsed.data.tenantId,
      p_tenant_slug: parsed.data.tenantSlug,
      p_idempotency_key: parsed.data.idempotencyKey,
      p_business_name: parsed.data.businessName,
      p_settlement_bank_code: parsed.data.settlementBankCode,
      p_settlement_bank_name: selectedBank.name,
      p_account_number: parsed.data.accountNumber,
      p_percentage_charge: PLACEHOLDER_PERCENTAGE_CHARGE,
    });
    initiateData = result.data;
    initiateError = result.error;
  } catch {
    // Defensive wrapper for a genuine transport-level failure - the outcome
    // is genuinely unknown, not a definite failure, matching payment-
    // actions.ts's own PAYMENT_OUTCOME_UNKNOWN precedent.
    return fail(
      "PAYMENT_OUTCOME_UNKNOWN",
      "We couldn't confirm this submission was recorded — check the status before retrying.",
    );
  }

  if (initiateError) {
    return attachDebugDetail(
      mapPaymentSubaccountRpcError(initiateError.message),
      initiateError.message,
    );
  }

  const initiateRow = rpcInitiateRow(initiateData);
  if (!initiateRow) return fail("INTERNAL_ERROR", "This could not be saved.");

  // An idempotent replay against an already-verified subaccount returns the
  // existing row as a safe no-op (initiate_payment_subaccount itself only
  // reaches this branch on an exact key replay, never a fresh submission -
  // a fresh submission against a verified row is rejected by the RPC before
  // this point) - nothing left to call Paystack for.
  if (initiateRow.status === "verified") {
    revalidatePath(path);
    return ok(
      { subaccountId: initiateRow.subaccount_id, status: initiateRow.status },
      "This bank account is already verified.",
    );
  }

  // Returns whether the finalize RPC call itself succeeded - code review
  // fix: the caller must know this, not just fire-and-forget, or a genuine
  // Paystack "verified" outcome can be reported to the user as success while
  // the DB write recording it silently failed.
  async function finalize(
    status: "verified" | "failed",
    details: {
      subaccountCode?: string;
      accountName?: string;
      verificationError?: string;
      // True only when the caller genuinely does not know whether Paystack
      // processed the request (network failure/unreachable) - false for a
      // definite Paystack-reported rejection. See 000144's own header
      // comment on payment_subaccounts.verification_outcome_unknown.
      outcomeUnknown?: boolean;
    },
  ): Promise<boolean> {
    try {
      const { error } = await supabase.rpc("finalize_payment_subaccount", {
        p_subaccount_id: initiateRow!.subaccount_id,
        p_status: status,
        p_subaccount_code: details.subaccountCode ?? null,
        p_account_name: details.accountName ?? null,
        p_verification_error: details.verificationError ?? null,
        p_outcome_unknown: details.outcomeUnknown ?? false,
      });
      if (error) throw error;
      return true;
    } catch (error) {
      // The row is left 'pending' if this itself fails - re-throwing here
      // would hide the *original* Paystack outcome behind a bookkeeping
      // failure. Logged for visibility; the caller decides what to report.
      console.error(
        `[payment-subaccount] finalize_payment_subaccount failed for ${initiateRow!.subaccount_id}:`,
        error,
      );
      return false;
    }
  }

  // Resolve the account name first, then create the subaccount - the
  // resolved account_name is what AC2's "verification" concept actually
  // rests on (Scope Decision #3), not a skip-straight-to-create shortcut.
  // Re-resolves server-side rather than trusting the client's earlier
  // preview call (resolvePaymentSubaccountAccount above).
  try {
    const resolveResult = await supabase.functions.invoke<
      PaystackFunctionResponse<{ accountName: string }>
    >("paystack", {
      body: {
        action: "resolve-account",
        accountNumber: parsed.data.accountNumber,
        bankCode: parsed.data.settlementBankCode,
      },
    });

    if (resolveResult.error || !resolveResult.data) {
      throw new Error("Account resolution was unreachable.");
    }
    if (!resolveResult.data.ok) {
      // Paystack definitively responded (rejected the request) - the
      // outcome is known, no subaccount was created, so an ordinary retry
      // stays safe.
      const message = resolveResult.data.error.message;
      await finalize("failed", {
        verificationError: message,
        outcomeUnknown: false,
      });
      revalidatePath(path);
      return fail("PAYMENT_SUBACCOUNT_VERIFICATION_FAILED", message);
    }

    const createResult = await supabase.functions.invoke<
      PaystackFunctionResponse<{ subaccountCode: string; accountName: string }>
    >("paystack", {
      body: {
        action: "create-subaccount",
        tenantId: parsed.data.tenantId,
        businessName: parsed.data.businessName,
        settlementBank: parsed.data.settlementBankCode,
        accountNumber: parsed.data.accountNumber,
        percentageCharge: PLACEHOLDER_PERCENTAGE_CHARGE,
      },
    });

    if (createResult.error || !createResult.data) {
      throw new Error("Bank account setup was unreachable.");
    }
    if (!createResult.data.ok) {
      const message = createResult.data.error.message;
      await finalize("failed", {
        verificationError: message,
        outcomeUnknown: false,
      });
      revalidatePath(path);
      return fail("PAYMENT_SUBACCOUNT_VERIFICATION_FAILED", message);
    }

    const finalized = await finalize("verified", {
      subaccountCode: createResult.data.data.subaccountCode,
      accountName:
        createResult.data.data.accountName ??
        resolveResult.data.data.accountName,
    });

    revalidatePath(path);
    if (!finalized) {
      return fail(
        "PAYMENT_OUTCOME_UNKNOWN",
        "Your bank account was verified, but we couldn't save it here — check the status below before retrying.",
      );
    }
    return ok(
      { subaccountId: initiateRow.subaccount_id, status: "verified" },
      "Bank account verified.",
    );
  } catch (error) {
    // The Edge Function call itself threw (network failure, not deployed,
    // etc.) - the outcome is genuinely unknown (Paystack may or may not
    // have processed the request), so this marks the row for manual review
    // rather than letting a normal retry silently reset it (the exact
    // duplicate-subaccount risk Story 10.5's code review surfaced for an
    // analogous external-call-fails-after-commit gap, extended here since
    // this call's own outcome can't be confirmed either way).
    await finalize("failed", {
      verificationError:
        error instanceof Error ? error.message : "Unknown error",
      outcomeUnknown: true,
    });
    revalidatePath(path);
    return fail(
      "PAYMENT_SUBACCOUNT_VERIFICATION_FAILED",
      "Could not confirm your bank account right now. Check the status below before retrying.",
    );
  }
}
