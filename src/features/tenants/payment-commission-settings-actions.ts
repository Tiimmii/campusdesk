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
import type { PaymentCommissionSettingsUpdateState } from "@/features/tenants/action-states";
import { setPaymentCommissionSettingsSchema } from "@/features/tenants/schemas";

type SetPaymentCommissionSettingsRpcRow = {
  settings_id: string;
  audit_event_id: string | null;
};

function parseSetPaymentCommissionSettingsFormData(formData: FormData) {
  const payload = {
    tenantId: formData.get("tenantId"),
    tenantSlug: formData.get("tenantSlug"),
    idempotencyKey: formData.get("idempotencyKey"),
    commissionPercentage: formData.get("commissionPercentage"),
    serviceFeePercentage: formData.get("serviceFeePercentage"),
    serviceFeeCapAmount: formData.get("serviceFeeCapAmount"),
  };

  return setPaymentCommissionSettingsSchema.safeParse(payload);
}

function mapPaymentCommissionSettingsError(
  message: string,
): ActionResult<never> {
  if (message.includes("PAYMENT_COMMISSION_SET_TENANT_NOT_FOUND")) {
    return fail("VALIDATION_FAILED", "Choose a valid in-scope school.", {
      fieldErrors: { tenantId: ["Choose a valid in-scope school."] },
    });
  }
  if (message.includes("PAYMENT_COMMISSION_SET_INVALID_COMMISSION")) {
    return fail("VALIDATION_FAILED", "Enter a valid commission percentage.", {
      fieldErrors: {
        commissionPercentage: ["Enter a value between 0 and 100."],
      },
    });
  }
  if (message.includes("PAYMENT_COMMISSION_SET_INVALID_SERVICE_FEE_CAP")) {
    return fail("VALIDATION_FAILED", "Enter a valid service fee cap.", {
      fieldErrors: { serviceFeeCapAmount: ["Enter a value 0 or greater."] },
    });
  }
  if (message.includes("PAYMENT_COMMISSION_SET_INVALID_SERVICE_FEE")) {
    return fail("VALIDATION_FAILED", "Enter a valid service fee percentage.", {
      fieldErrors: {
        serviceFeePercentage: ["Enter a value between 0 and 100."],
      },
    });
  }
  if (message.includes("PAYMENT_COMMISSION_SET_IDEMPOTENCY_KEY_REUSED")) {
    return fail(
      "VALIDATION_FAILED",
      "This request was already submitted with different values. Refresh and try again.",
    );
  }
  if (
    message.includes("PAYMENT_COMMISSION_SET_FORBIDDEN") ||
    message.includes("PAYMENT_COMMISSION_SET_PROFILE_REQUIRED")
  ) {
    return fail(
      "FORBIDDEN",
      "Only Platform platform administrators can configure commission and service fee settings.",
    );
  }
  if (message.includes("PAYMENT_COMMISSION_SET_AUDIT_MODULE_NOT_FOUND")) {
    return fail(
      "AUDIT_WRITE_FAILED",
      "Settings were not saved because the audit module could not be resolved.",
    );
  }
  if (message.includes("PAYMENT_COMMISSION_SET_CONCURRENT_WRITE")) {
    return fail(
      "VALIDATION_FAILED",
      "This school's settings just changed elsewhere. Refresh and try again.",
    );
  }

  return fail(
    "INTERNAL_ERROR",
    "Commission and service fee settings could not be saved.",
  );
}

export async function setPaymentCommissionSettings(
  _previousState: PaymentCommissionSettingsUpdateState,
  formData: FormData,
): Promise<PaymentCommissionSettingsUpdateState> {
  const parsed = parseSetPaymentCommissionSettingsFormData(formData);

  if (!parsed.success) {
    return fail("VALIDATION_FAILED", "Check the commission fields.", {
      fieldErrors: parsed.error.flatten().fieldErrors,
    });
  }

  // Code review fix: requirePermission's own moduleSlug option is a real,
  // enforcing rejection (requireModuleEnabled -> MODULE_DISABLED), not a
  // cosmetic check - passing "finance" here would have blocked configuring
  // any school whose finance module isn't active yet, and blocked setting
  // the platform tenant's own default row entirely (it has no finance
  // tenant_modules row at all). Scope Decision #5's "cosmetic UX gate" is
  // the control component's own client-side disabled={!moduleActive} -
  // deliberately no moduleSlug passed here, matching the RPC's own real
  // boundary (has_platform_role only, no module check).
  const permission = await requirePermission({
    tenantId: parsed.data.tenantId,
    permissionCode: "finance.commission.manage",
    allowPlatformAuthority: true,
  });

  if (!permission.ok) {
    return permission;
  }

  if (!permission.data.actor.isPlatformActor) {
    return fail(
      "FORBIDDEN",
      "Only Platform platform administrators can configure commission and service fee settings.",
    );
  }

  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc(
    "set_payment_commission_settings",
    {
      p_tenant_id: parsed.data.tenantId,
      p_idempotency_key: parsed.data.idempotencyKey,
      p_commission_percentage: parsed.data.commissionPercentage,
      p_service_fee_percentage: parsed.data.serviceFeePercentage,
      p_service_fee_cap_amount: parsed.data.serviceFeeCapAmount,
    },
  );

  if (error) {
    return attachDebugDetail(
      mapPaymentCommissionSettingsError(error.message),
      error.message,
    );
  }

  const row = Array.isArray(data)
    ? (data[0] as SetPaymentCommissionSettingsRpcRow | undefined)
    : (data as SetPaymentCommissionSettingsRpcRow | null);

  if (!row) {
    return fail(
      "INTERNAL_ERROR",
      "Commission and service fee settings could not be saved.",
    );
  }

  revalidatePath(`/platform/tenants/${parsed.data.tenantSlug}`);

  return ok(
    {
      tenantId: parsed.data.tenantId,
      commissionPercentage: parsed.data.commissionPercentage,
      serviceFeePercentage: parsed.data.serviceFeePercentage,
      serviceFeeCapAmount: parsed.data.serviceFeeCapAmount,
    },
    "Commission and service fee settings saved.",
  );
}
