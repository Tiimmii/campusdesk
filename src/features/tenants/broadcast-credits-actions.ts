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
import type {
  BroadcastCreditsAdjustState,
  BroadcastCreditsGrantState,
} from "@/features/tenants/action-states";
import {
  grantBroadcastCreditsSchema,
  setBroadcastCreditBalanceSchema,
} from "@/features/tenants/schemas";

type BroadcastCreditsGrantRpcRow = {
  ledger_entry_id: string;
  tenant_id: string;
  tenant_slug: string;
  amount: number;
  new_balance: number;
  granted_at: string;
  audit_event_id: string;
};

function parseGrantBroadcastCreditsFormData(formData: FormData) {
  const payload = {
    tenantId: formData.get("tenantId"),
    tenantSlug: formData.get("tenantSlug"),
    idempotencyKey: formData.get("idempotencyKey"),
    amount: formData.get("amount"),
    note: formData.get("note"),
  };

  return grantBroadcastCreditsSchema.safeParse(payload);
}

function mapBroadcastCreditsGrantError(message: string): ActionResult<never> {
  if (message.includes("BROADCAST_CREDITS_GRANT_TENANT_NOT_FOUND")) {
    return fail("VALIDATION_FAILED", "Choose a valid in-scope school.", {
      fieldErrors: {
        tenantId: ["Choose a valid in-scope school."],
        tenantSlug: ["Choose a valid school route."],
      },
    });
  }

  if (message.includes("BROADCAST_CREDITS_GRANT_INVALID_AMOUNT")) {
    return fail("VALIDATION_FAILED", "Enter a valid credit amount.", {
      fieldErrors: { amount: ["Enter an amount greater than zero."] },
    });
  }

  if (message.includes("BROADCAST_CREDITS_GRANT_IDEMPOTENCY_KEY_REUSED")) {
    return fail(
      "VALIDATION_FAILED",
      "This grant request was already submitted with different values. Refresh and try again.",
    );
  }

  if (
    message.includes("BROADCAST_CREDITS_GRANT_FORBIDDEN") ||
    message.includes("BROADCAST_CREDITS_GRANT_PROFILE_REQUIRED")
  ) {
    return fail(
      "FORBIDDEN",
      "Only Platform platform administrators can grant broadcast credits.",
    );
  }

  if (message.includes("BROADCAST_CREDITS_GRANT_AUDIT_MODULE_NOT_FOUND")) {
    return fail(
      "AUDIT_WRITE_FAILED",
      "Credits were not granted because the audit module could not be resolved.",
    );
  }

  return fail("INTERNAL_ERROR", "Broadcast credits could not be granted.");
}

async function persistBroadcastCreditsGrant(input: {
  tenantId: string;
  tenantSlug: string;
  idempotencyKey: string;
  amount: number;
  note?: string;
}) {
  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc("grant_broadcast_credits", {
    p_tenant_id: input.tenantId,
    p_tenant_slug: input.tenantSlug,
    p_idempotency_key: input.idempotencyKey,
    p_amount: input.amount,
    p_note: input.note ?? null,
  });

  if (error) {
    return attachDebugDetail(
      mapBroadcastCreditsGrantError(error.message),
      error.message,
    );
  }

  const row = Array.isArray(data)
    ? (data[0] as BroadcastCreditsGrantRpcRow | undefined)
    : (data as BroadcastCreditsGrantRpcRow | null);

  return row
    ? ok(row)
    : fail("INTERNAL_ERROR", "Broadcast credits could not be granted.");
}

export async function grantBroadcastCredits(
  _previousState: BroadcastCreditsGrantState,
  formData: FormData,
): Promise<BroadcastCreditsGrantState> {
  const parsed = parseGrantBroadcastCreditsFormData(formData);

  if (!parsed.success) {
    return fail("VALIDATION_FAILED", "Check the broadcast credits fields.", {
      fieldErrors: parsed.error.flatten().fieldErrors,
    });
  }

  const permission = await requirePermission({
    tenantId: parsed.data.tenantId,
    permissionCode: "broadcast_credits.grant",
    moduleSlug: "email_broadcasting",
    allowPlatformAuthority: true,
  });

  if (!permission.ok) {
    return permission;
  }

  if (!permission.data.actor.isPlatformActor) {
    return fail(
      "FORBIDDEN",
      "Only Platform platform administrators can grant broadcast credits.",
    );
  }

  const persisted = await persistBroadcastCreditsGrant({
    tenantId: parsed.data.tenantId,
    tenantSlug: parsed.data.tenantSlug,
    idempotencyKey: parsed.data.idempotencyKey,
    amount: parsed.data.amount,
    note: parsed.data.note,
  });

  if (!persisted.ok) {
    return persisted;
  }

  revalidatePath(`/platform/tenants/${persisted.data.tenant_slug}`);

  return ok(
    {
      tenantId: persisted.data.tenant_id,
      tenantSlug: persisted.data.tenant_slug,
      amount: persisted.data.amount,
      newBalance: persisted.data.new_balance,
      grantedAt: persisted.data.granted_at,
    },
    `${persisted.data.amount.toLocaleString()} broadcast credits granted.`,
  );
}

type BroadcastCreditsAdjustRpcRow = {
  ledger_entry_id: string | null;
  tenant_id: string;
  tenant_slug: string;
  previous_balance: number;
  new_balance: number;
  delta: number;
  adjusted_at: string;
  audit_event_id: string | null;
};

function parseSetBroadcastCreditBalanceFormData(formData: FormData) {
  const payload = {
    tenantId: formData.get("tenantId"),
    tenantSlug: formData.get("tenantSlug"),
    idempotencyKey: formData.get("idempotencyKey"),
    newBalance: formData.get("newBalance"),
    note: formData.get("note"),
  };

  return setBroadcastCreditBalanceSchema.safeParse(payload);
}

function mapBroadcastCreditsAdjustError(message: string): ActionResult<never> {
  if (message.includes("BROADCAST_CREDITS_ADJUST_TENANT_NOT_FOUND")) {
    return fail("VALIDATION_FAILED", "Choose a valid in-scope school.", {
      fieldErrors: {
        tenantId: ["Choose a valid in-scope school."],
        tenantSlug: ["Choose a valid school route."],
      },
    });
  }

  if (message.includes("BROADCAST_CREDITS_ADJUST_INVALID_BALANCE")) {
    return fail("VALIDATION_FAILED", "Enter a valid balance.", {
      fieldErrors: { newBalance: ["Enter a whole number, 0 or greater."] },
    });
  }

  if (message.includes("BROADCAST_CREDITS_ADJUST_IDEMPOTENCY_KEY_REUSED")) {
    return fail(
      "VALIDATION_FAILED",
      "This adjustment request was already submitted with different values. Refresh and try again.",
    );
  }

  if (
    message.includes("BROADCAST_CREDITS_ADJUST_FORBIDDEN") ||
    message.includes("BROADCAST_CREDITS_ADJUST_PROFILE_REQUIRED")
  ) {
    return fail(
      "FORBIDDEN",
      "Only Platform platform administrators can adjust broadcast credit balances.",
    );
  }

  if (message.includes("BROADCAST_CREDITS_ADJUST_AUDIT_MODULE_NOT_FOUND")) {
    return fail(
      "AUDIT_WRITE_FAILED",
      "The balance was not adjusted because the audit module could not be resolved.",
    );
  }

  return fail(
    "INTERNAL_ERROR",
    "The broadcast credit balance could not be adjusted.",
  );
}

async function persistBroadcastCreditsAdjustment(input: {
  tenantId: string;
  tenantSlug: string;
  idempotencyKey: string;
  newBalance: number;
  note?: string;
}) {
  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc("set_broadcast_credit_balance", {
    p_tenant_id: input.tenantId,
    p_tenant_slug: input.tenantSlug,
    p_idempotency_key: input.idempotencyKey,
    p_new_balance: input.newBalance,
    p_note: input.note ?? null,
  });

  if (error) {
    return attachDebugDetail(
      mapBroadcastCreditsAdjustError(error.message),
      error.message,
    );
  }

  const row = Array.isArray(data)
    ? (data[0] as BroadcastCreditsAdjustRpcRow | undefined)
    : (data as BroadcastCreditsAdjustRpcRow | null);

  return row
    ? ok(row)
    : fail(
        "INTERNAL_ERROR",
        "The broadcast credit balance could not be adjusted.",
      );
}

export async function setBroadcastCreditBalance(
  _previousState: BroadcastCreditsAdjustState,
  formData: FormData,
): Promise<BroadcastCreditsAdjustState> {
  const parsed = parseSetBroadcastCreditBalanceFormData(formData);

  if (!parsed.success) {
    return fail("VALIDATION_FAILED", "Check the broadcast credits fields.", {
      fieldErrors: parsed.error.flatten().fieldErrors,
    });
  }

  const permission = await requirePermission({
    tenantId: parsed.data.tenantId,
    permissionCode: "broadcast_credits.grant",
    moduleSlug: "email_broadcasting",
    allowPlatformAuthority: true,
  });

  if (!permission.ok) {
    return permission;
  }

  if (!permission.data.actor.isPlatformActor) {
    return fail(
      "FORBIDDEN",
      "Only Platform platform administrators can adjust broadcast credit balances.",
    );
  }

  const persisted = await persistBroadcastCreditsAdjustment({
    tenantId: parsed.data.tenantId,
    tenantSlug: parsed.data.tenantSlug,
    idempotencyKey: parsed.data.idempotencyKey,
    newBalance: parsed.data.newBalance,
    note: parsed.data.note,
  });

  if (!persisted.ok) {
    return persisted;
  }

  revalidatePath(`/platform/tenants/${persisted.data.tenant_slug}`);

  return ok(
    {
      tenantId: persisted.data.tenant_id,
      tenantSlug: persisted.data.tenant_slug,
      previousBalance: persisted.data.previous_balance,
      newBalance: persisted.data.new_balance,
      delta: persisted.data.delta,
      adjustedAt: persisted.data.adjusted_at,
    },
    persisted.data.delta === 0
      ? "Balance already matched the requested value - no change made."
      : `Balance adjusted to ${persisted.data.new_balance.toLocaleString()} credits.`,
  );
}
