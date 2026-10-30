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
import type { BroadcastCreditPricingUpdateState } from "@/features/tenants/action-states";
import { setBroadcastCreditPricingSchema } from "@/features/tenants/schemas";

type SetBroadcastCreditPricingRpcRow = {
  price_per_credit_naira: number;
  updated_at: string;
};

function mapSetBroadcastCreditPricingError(
  message: string,
): ActionResult<never> {
  if (message.includes("BROADCAST_CREDIT_PRICING_SET_INVALID_PRICE")) {
    return fail("VALIDATION_FAILED", "Enter a price greater than zero.", {
      fieldErrors: {
        pricePerCreditNaira: ["Enter a price greater than zero."],
      },
    });
  }
  if (
    message.includes("BROADCAST_CREDIT_PRICING_SET_FORBIDDEN") ||
    message.includes("BROADCAST_CREDIT_PRICING_SET_PROFILE_REQUIRED")
  ) {
    return fail(
      "FORBIDDEN",
      "Only Platform platform administrators can set the broadcast credit price.",
    );
  }
  if (message.includes("BROADCAST_CREDIT_PRICING_SET_AUDIT_MODULE_NOT_FOUND")) {
    return fail(
      "AUDIT_WRITE_FAILED",
      "The price was not saved because the audit module could not be resolved.",
    );
  }

  return fail(
    "INTERNAL_ERROR",
    "The broadcast credit price could not be saved.",
  );
}

// Platform-wide setting, not tenant-scoped - requirePermission is called
// with allowPlatformAuthority only (no tenantId/tenantSlug to check against),
// mirroring set_broadcast_credit_pricing's own has_platform_role-only gate.
export async function setBroadcastCreditPricing(
  _previousState: BroadcastCreditPricingUpdateState,
  formData: FormData,
): Promise<BroadcastCreditPricingUpdateState> {
  const parsed = setBroadcastCreditPricingSchema.safeParse({
    pricePerCreditNaira: formData.get("pricePerCreditNaira"),
  });

  if (!parsed.success) {
    return fail("VALIDATION_FAILED", "Check the price field.", {
      fieldErrors: parsed.error.flatten().fieldErrors,
    });
  }

  // Genuinely platform-wide - no target school tenant to check against.
  // Passes the platform tenant's own slug ('platform', seeded in 000145) so
  // requireTenantContext resolves the caller's own platform membership
  // directly, then checks that membership already holds
  // broadcast_credits.grant (the existing Platform-only permission from
  // 000137 - reused here rather than inventing a second one just for
  // pricing, since both are Platform-only broadcast-credit administration).
  const permission = await requirePermission({
    tenantSlug: "platform",
    allowPlatformAuthority: true,
    permissionCode: "broadcast_credits.grant",
  });

  if (!permission.ok || !permission.data.actor.isPlatformActor) {
    return fail(
      "FORBIDDEN",
      "Only Platform platform administrators can set the broadcast credit price.",
    );
  }

  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc("set_broadcast_credit_pricing", {
    p_price_per_credit_naira: parsed.data.pricePerCreditNaira,
  });

  if (error) {
    return attachDebugDetail(
      mapSetBroadcastCreditPricingError(error.message),
      error.message,
    );
  }

  const row = Array.isArray(data)
    ? (data[0] as SetBroadcastCreditPricingRpcRow | undefined)
    : (data as SetBroadcastCreditPricingRpcRow | null);

  if (!row) {
    return fail(
      "INTERNAL_ERROR",
      "The broadcast credit price could not be saved.",
    );
  }

  revalidatePath("/platform/broadcast-credits");

  return ok(
    {
      pricePerCreditNaira: row.price_per_credit_naira,
      updatedAt: row.updated_at,
    },
    "Broadcast credit price saved.",
  );
}
