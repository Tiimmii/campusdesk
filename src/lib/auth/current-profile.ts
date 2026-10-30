import "server-only";

import { cache } from "react";

import { createServerSupabaseClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/auth/current-user";
import { resolveAvatarUrl } from "@/lib/auth/avatar-signed-url";

type ProfileStatus = "active" | "invited" | "disabled" | "archived";
type TenantType = "platform" | "school";

export type ActorMembership = {
  id: string;
  tenantId: string;
  tenantSlug: string | null;
  tenantDisplayName: string | null;
  tenantType: TenantType | null;
  tenantStatus: string | null;
  tenantDeletedAt: string | null;
  status: string;
  scope: Record<string, unknown>;
  roleTemplateSlug: string | null;
  permissionCodes: string[];
};

export type CurrentProfileResult =
  | { status: "unauthenticated"; user: null; profile: null; memberships: [] }
  | {
      status: "missing-profile";
      user: { id: string; email?: string };
      profile: null;
      memberships: [];
    }
  | {
      status: "disabled-profile";
      user: { id: string; email?: string };
      profile: {
        id: string;
        authUserId: string;
        email: string | null;
        displayName: string | null;
        avatarUrl: string | null;
        // s12-6 follow-on: Platform-only personal branding preference (see
        // 000098_platform_personal_branding.sql). Resolved here regardless of
        // tenant/Platform context, same as avatarUrl - only PlatformShell ever
        // reads it.
        platformPrimaryColorHex: string | null;
        platformAccentColorHex: string | null;
        // s12-6 follow-on (full theme parity): only the 3 fields PlatformShell
        // actually applies live are threaded here - platformHighlightColorHex/
        // platformNotificationColorHex are stored and shown in the settings
        // page's own picker/preview but never applied to the live shell,
        // mirroring TenantShell's own identical real behavior for those two
        // branding fields.
        platformFontFamily: string | null;
        status: ProfileStatus;
      };
      memberships: [];
    }
  | {
      status: "resolved";
      user: { id: string; email?: string };
      profile: {
        id: string;
        authUserId: string;
        email: string | null;
        displayName: string | null;
        avatarUrl: string | null;
        platformPrimaryColorHex: string | null;
        platformAccentColorHex: string | null;
        // s12-6 follow-on (full theme parity): only the 3 fields PlatformShell
        // actually applies live are threaded here - platformHighlightColorHex/
        // platformNotificationColorHex are stored and shown in the settings
        // page's own picker/preview but never applied to the live shell,
        // mirroring TenantShell's own identical real behavior for those two
        // branding fields.
        platformFontFamily: string | null;
        status: ProfileStatus;
      };
      memberships: ActorMembership[];
    };

type MembershipRow = {
  id: string;
  tenant_id: string;
  status: string;
  scope: Record<string, unknown> | null;
  tenants: {
    slug: string | null;
    display_name: string | null;
    tenant_type: TenantType | null;
    status: string | null;
    deleted_at: string | null;
  } | null;
  role_templates: {
    slug: string | null;
    role_template_permissions:
      | {
          granted: boolean;
          permissions: {
            code: string | null;
          } | null;
        }[]
      | null;
  } | null;
};

// Request-scoped dedup only (see getCurrentUser's comment) - both the
// tenant layout and every page under it call this independently for the
// same navigation, and each fully resolves it (profile row + every active
// membership + role/permission join) - this makes that cost paid once per
// request instead of once per Server Component that needs it.
export const getCurrentProfile = cache(
  async (): Promise<CurrentProfileResult> => {
    const userResult = await getCurrentUser();

    if (userResult.status === "unauthenticated") {
      return {
        status: "unauthenticated",
        user: null,
        profile: null,
        memberships: [],
      };
    }

    const supabase = await createServerSupabaseClient();
    const { data: profile } = await supabase
      .from("user_profiles")
      .select(
        "id, auth_user_id, email, display_name, avatar_url, platform_primary_color_hex, platform_accent_color_hex, platform_font_family, status",
      )
      .eq("auth_user_id", userResult.user.id)
      .maybeSingle();

    if (!profile) {
      return {
        status: "missing-profile",
        user: userResult.user,
        profile: null,
        memberships: [],
      };
    }

    const resolvedProfile = {
      id: profile.id as string,
      authUserId: profile.auth_user_id as string,
      email: profile.email as string | null,
      displayName: profile.display_name as string | null,
      avatarUrl: await resolveAvatarUrl(
        supabase,
        profile.avatar_url as string | null,
      ),
      platformPrimaryColorHex: profile.platform_primary_color_hex as string | null,
      platformAccentColorHex: profile.platform_accent_color_hex as string | null,
      platformFontFamily: profile.platform_font_family as string | null,
      status: profile.status as ProfileStatus,
    };

    if (resolvedProfile.status !== "active") {
      return {
        status: "disabled-profile",
        user: userResult.user,
        profile: resolvedProfile,
        memberships: [],
      };
    }

    const { data: memberships } = await supabase
      .from("memberships")
      .select(
        `
        id,
        tenant_id,
        tenants (
          slug,
          display_name,
          tenant_type,
          status,
          deleted_at
        ),
        status,
        scope,
        role_templates (
          slug,
          role_template_permissions (
            granted,
            permissions (
              code
            )
          )
        )
      `,
      )
      .eq("user_profile_id", resolvedProfile.id)
      .eq("status", "active")
      .is("deleted_at", null);

    return {
      status: "resolved",
      user: userResult.user,
      profile: resolvedProfile,
      memberships: ((memberships ?? []) as unknown as MembershipRow[]).map(
        (membership) => ({
          id: membership.id,
          tenantId: membership.tenant_id,
          tenantSlug: membership.tenants?.slug ?? null,
          tenantDisplayName: membership.tenants?.display_name ?? null,
          tenantType: membership.tenants?.tenant_type ?? null,
          tenantStatus: membership.tenants?.status ?? null,
          tenantDeletedAt: membership.tenants?.deleted_at ?? null,
          status: membership.status,
          scope: membership.scope ?? {},
          roleTemplateSlug: membership.role_templates?.slug ?? null,
          permissionCodes:
            membership.role_templates?.role_template_permissions
              ?.filter((entry) => entry.granted)
              .map((entry) => entry.permissions?.code)
              .filter((code): code is string => Boolean(code)) ?? [],
        }),
      ),
    };
  },
);
