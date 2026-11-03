import type { SupabaseClient } from "@supabase/supabase-js";

import type { LimiterPort, LimitResult } from "../ports/types.ts";

// Postgres-backed limits and budget (AD-5). Needs a service-role client: the
// RPCs are not executable by anon or authenticated.
export function createPgLimiter(client: SupabaseClient): LimiterPort {
  return {
    async consume({ surface, actorKey, actorKind }): Promise<LimitResult> {
      const { data, error } = await client.rpc("chat_consume_budget", {
        p_surface: surface,
        p_actor_key: actorKey,
        p_actor_kind: actorKind,
      });
      // If the guard itself fails, refuse: never spend without a budget check.
      if (error || !data) return { allowed: false, reason: "cap" };
      if (data.allowed) {
        return {
          allowed: true,
          remainingToday: data.remaining_today ?? undefined,
          resetAt: data.reset_at ?? undefined,
        };
      }
      return {
        allowed: false,
        reason: data.reason,
        resetAt: data.reset_at ?? undefined,
      };
    },
    async recordUsage({ surface, inputTokens, outputTokens }) {
      await client.rpc("chat_record_usage", {
        p_surface: surface,
        p_input_tokens: inputTokens,
        p_output_tokens: outputTokens,
      });
    },
  };
}
