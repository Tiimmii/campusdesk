import "server-only";

import { createServerSupabaseClient } from "@/lib/supabase/server";

export type PlatformTeamMemberRow = {
  membershipId: string;
  profileId: string;
  displayName: string | null;
  email: string | null;
  membershipStatus: string;
  profileStatus: string | null;
  invitationStatus: string;
  invitedAt: string | null;
  activatedAt: string | null;
  roleSlug: string | null;
  roleDisplayName: string | null;
};

type MembershipRow = {
  id: string;
  user_profile_id: string;
  status: string;
  invitation_email: string | null;
  invitation_status: string;
  invited_at: string | null;
  activated_at: string | null;
  user_profiles: {
    display_name: string | null;
    email: string | null;
    status: string | null;
  } | null;
  role_templates: {
    slug: string | null;
    display_name: string | null;
  } | null;
};

// Server-rendered list only, mirroring listGuardians/listStaff - Platform's
// team roster is small (a handful of platform operators), so there is
// deliberately no client-side search/filter/pagination hook here, unlike
// the tenant records tables this otherwise mirrors.
export async function listPlatformTeamMembers(): Promise<PlatformTeamMemberRow[]> {
  const supabase = await createServerSupabaseClient();
  const { data: tenant, error: tenantError } = await supabase
    .from("tenants")
    .select("id")
    .eq("tenant_type", "platform")
    .is("deleted_at", null)
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle();

  if (tenantError) {
    throw new Error("PLATFORM_TEAM_TENANT_LOOKUP_FAILED");
  }

  if (!tenant) {
    return [];
  }

  // memberships has two FKs to user_profiles (user_profile_id and
  // invited_by_profile_id) - the embed is ambiguous to PostgREST without an
  // explicit hint naming which column to join through.
  const { data, error } = await supabase
    .from("memberships")
    .select(
      `
      id,
      user_profile_id,
      status,
      invitation_email,
      invitation_status,
      invited_at,
      activated_at,
      user_profiles!memberships_user_profile_id_fkey ( display_name, email, status ),
      role_templates ( slug, display_name )
      `,
    )
    .eq("tenant_id", tenant.id)
    .is("deleted_at", null)
    .order("invited_at", { ascending: false, nullsFirst: false });

  if (error) {
    throw new Error(`PLATFORM_TEAM_LIST_FAILED: ${error.message}`);
  }

  return ((data ?? []) as unknown as MembershipRow[]).map((row) => ({
    membershipId: row.id,
    profileId: row.user_profile_id,
    displayName: row.user_profiles?.display_name ?? null,
    email: row.user_profiles?.email ?? row.invitation_email,
    membershipStatus: row.status,
    profileStatus: row.user_profiles?.status ?? null,
    invitationStatus: row.invitation_status,
    invitedAt: row.invited_at,
    activatedAt: row.activated_at,
    roleSlug: row.role_templates?.slug ?? null,
    roleDisplayName: row.role_templates?.display_name ?? null,
  }));
}
