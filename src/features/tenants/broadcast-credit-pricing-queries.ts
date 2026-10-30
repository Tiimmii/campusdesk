import "server-only";

import { createServerSupabaseClient } from "@/lib/supabase/server";

// Review fix: the RPC now requires real authorization context - a tenant
// caller must hold broadcast_credits.view on an email_broadcasting-active
// tenant, a platform caller (Platform's own pricing page, no tenant argument)
// must hold platform_super_admin. Previously any authenticated user of any
// tenant (or none) could read the platform-wide price.
//
// Returns null when Platform hasn't configured a price yet (AC3) - a real,
// expected state at launch, not an error.
export async function getBroadcastCreditPricing(tenant?: {
  tenantId: string;
  tenantSlug: string;
}): Promise<number | null> {
  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc("get_broadcast_credit_pricing", {
    p_tenant_id: tenant?.tenantId ?? null,
    p_tenant_slug: tenant?.tenantSlug ?? null,
  });

  if (error) {
    throw new Error("BROADCAST_CREDIT_PRICING_READ_FAILED");
  }

  return data === null ? null : Number(data);
}
