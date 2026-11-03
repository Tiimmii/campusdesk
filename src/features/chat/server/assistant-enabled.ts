import "server-only";

import { switchedOffByEnv } from "../core/guards.ts";
import { createServerSupabaseClient } from "@/lib/supabase/server";

// Whether the school assistant is on for one school: the environment switch,
// then the school's own setting (FR-17). A school with no row has it on. The
// read runs as the signed-in member, whose row-level policy allows it.
export async function isSchoolAssistantEnabled(tenantId: string) {
  if (switchedOffByEnv("school", process.env)) return false;
  try {
    const supabase = await createServerSupabaseClient();
    const { data } = await supabase
      .from("chat_tenant_settings")
      .select("assistant_enabled")
      .eq("tenant_id", tenantId)
      .maybeSingle();
    return data?.assistant_enabled !== false;
  } catch {
    // Unknown means on: the budget and the route's own checks still apply.
    return true;
  }
}
