import "server-only";

import { createServerSupabaseClient } from "@/lib/supabase/server";
import { resolveAvatarUrl } from "@/lib/auth/avatar-signed-url";

export type OwnProfileDetails = {
  displayName: string | null;
  firstName: string | null;
  lastName: string | null;
  phone: string | null;
  email: string | null;
  avatarPath: string | null;
  avatarUrl: string | null;
  platformPrimaryColorHex: string | null;
  platformAccentColorHex: string | null;
  platformHighlightColorHex: string | null;
  platformNotificationColorHex: string | null;
  platformFontFamily: string | null;
};

// Deliberately separate from getCurrentProfile() (the hot-path identity
// resolver every authenticated page already calls) - the account settings
// page is the one place that needs the full editable field set
// (first/last name, phone, the raw avatar path for change-detection), and
// adding those to the resolver that runs on every single page would widen
// its query for no benefit anywhere else. Mirrors how getCurrentTenantBranding
// is its own page-scoped query rather than folded into the tenant-context
// resolver.
export async function getOwnProfileDetails(
  authUserId: string,
): Promise<OwnProfileDetails | null> {
  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase
    .from("user_profiles")
    .select(
      "display_name, first_name, last_name, phone, email, avatar_url, platform_primary_color_hex, platform_accent_color_hex, platform_highlight_color_hex, platform_notification_color_hex, platform_font_family",
    )
    .eq("auth_user_id", authUserId)
    .maybeSingle();

  if (error) {
    console.error("[account] failed to load own profile details", error);
  }

  if (!data) return null;

  const avatarPath = data.avatar_url as string | null;

  return {
    displayName: data.display_name as string | null,
    firstName: data.first_name as string | null,
    lastName: data.last_name as string | null,
    phone: data.phone as string | null,
    email: data.email as string | null,
    avatarPath,
    avatarUrl: await resolveAvatarUrl(supabase, avatarPath),
    platformPrimaryColorHex: data.platform_primary_color_hex as string | null,
    platformAccentColorHex: data.platform_accent_color_hex as string | null,
    platformHighlightColorHex: data.platform_highlight_color_hex as string | null,
    platformNotificationColorHex: data.platform_notification_color_hex as
      | string
      | null,
    platformFontFamily: data.platform_font_family as string | null,
  };
}

export type OwnLoginHistoryEntry = {
  id: string;
  action: string;
  outcome: string;
  occurredAt: string;
};

// User-reported gap: sign-in/out events were already recorded to
// audit_events (auth-events.ts) but no user - not even a School
// Administrator - could see their own history, since the table's only RLS
// policy granted access via tenant membership or the platform_super_admin
// platform role, and auth events are tenant_id null (platform-scoped, not
// tied to any one school). Fixed with a second, self-visibility-only RLS
// policy (000107) rather than an RPC - a plain filtered select is enough
// once RLS allows it.
export async function getOwnLoginHistory(
  authUserId: string,
  limit = 15,
): Promise<OwnLoginHistoryEntry[]> {
  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase
    .from("audit_events")
    .select("id, action, outcome, occurred_at")
    .eq("actor_auth_user_id", authUserId)
    .eq("entity_type", "auth")
    .order("occurred_at", { ascending: false })
    .limit(limit);

  if (error) {
    console.error("[account] failed to load own login history", error);
    return [];
  }

  return (data ?? []).map((row) => ({
    id: row.id as string,
    action: row.action as string,
    outcome: row.outcome as string,
    occurredAt: row.occurred_at as string,
  }));
}
