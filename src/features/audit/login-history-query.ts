import "server-only";

import { createServerSupabaseClient } from "@/lib/supabase/server";

export type TenantLoginHistoryEntry = {
  id: string;
  action: string;
  outcome: string;
  occurredAt: string;
  actorDisplayName: string | null;
  actorEmail: string | null;
};

// Admin-only (audit.read) view of every current tenant member's own
// sign-in/out activity - see 000108's own comment for why this needs a
// dedicated RPC rather than list_audit_events or a widened RLS policy
// (auth events are tenant_id/actor_profile_id null on every row).
export async function getTenantLoginHistory(
  tenantId: string,
  limit = 50,
): Promise<TenantLoginHistoryEntry[]> {
  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc("list_tenant_login_history", {
    p_tenant_id: tenantId,
    p_limit: limit,
  });

  if (error) {
    console.error("[audit] failed to load tenant login history", error);
    return [];
  }

  return ((data ?? []) as unknown as Record<string, unknown>[]).map((row) => ({
    id: row.id as string,
    action: row.action as string,
    outcome: row.outcome as string,
    occurredAt: row.occurred_at as string,
    actorDisplayName: row.actor_display_name as string | null,
    actorEmail: row.actor_email as string | null,
  }));
}
