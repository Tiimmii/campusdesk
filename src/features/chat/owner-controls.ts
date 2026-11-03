"use server";

import { revalidatePath } from "next/cache";

import { fail, ok, type ActionResult } from "@/lib/errors/action-result";
import { createServerSupabaseClient } from "@/lib/supabase/server";

export type ChatSettingsRow = {
  enabled: boolean;
  landing_enabled: boolean;
  school_enabled: boolean;
  anon_per_minute: number;
  anon_per_day: number;
  user_per_minute: number;
  user_per_day: number;
  global_per_minute: number;
  global_per_day: number;
  global_per_month: number;
};

export type ChatOwnerOverview = {
  settings: ChatSettingsRow;
  today: { landing: number; school: number };
  month: { landing: number; school: number };
  usage: {
    day: string;
    surface: "landing" | "school";
    requests: number;
    inputTokens: number;
    outputTokens: number;
  }[];
};

const INT_KEYS = [
  "anon_per_minute",
  "anon_per_day",
  "user_per_minute",
  "user_per_day",
  "global_per_minute",
  "global_per_day",
  "global_per_month",
] as const;
const BOOL_KEYS = ["enabled", "landing_enabled", "school_enabled"] as const;

// Both calls run as the signed-in user: the functions themselves require the
// Platform super administrator role, so a non-owner gets "forbidden" whatever
// the page shows.
export async function loadChatOwnerOverview(): Promise<
  ActionResult<ChatOwnerOverview>
> {
  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc("chat_admin_overview");
  if (error) {
    return fail(
      error.message.includes("FORBIDDEN") ? "FORBIDDEN" : "INTERNAL_ERROR",
      "The assistant overview is not available.",
    );
  }
  return ok(data as unknown as ChatOwnerOverview);
}

export async function updateChatSettings(
  input: Partial<Record<(typeof INT_KEYS)[number], number>> &
    Partial<Record<(typeof BOOL_KEYS)[number], boolean>>,
): Promise<ActionResult<{ saved: true }>> {
  const clean: Record<string, number | boolean> = {};
  for (const key of INT_KEYS) {
    const value = input[key];
    if (value === undefined) continue;
    if (!Number.isInteger(value) || value < 1 || value > 1_000_000) {
      return fail(
        "VALIDATION_FAILED",
        "Limits must be whole numbers from 1 up.",
      );
    }
    clean[key] = value;
  }
  for (const key of BOOL_KEYS) {
    const value = input[key];
    if (value === undefined) continue;
    if (typeof value !== "boolean") {
      return fail("VALIDATION_FAILED", "Switches must be on or off.");
    }
    clean[key] = value;
  }

  const supabase = await createServerSupabaseClient();
  const { error } = await supabase.rpc("chat_admin_update_settings", {
    p_settings: clean,
  });
  if (error) {
    return fail(
      error.message.includes("FORBIDDEN") ? "FORBIDDEN" : "INTERNAL_ERROR",
      error.message.includes("FORBIDDEN")
        ? "Only the platform owner can change this."
        : "The settings could not be saved.",
    );
  }
  revalidatePath("/platform/assistant");
  return ok({ saved: true });
}
