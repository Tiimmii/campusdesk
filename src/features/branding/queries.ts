import "server-only";

import { createServerSupabaseClient } from "@/lib/supabase/server";
import { createServiceRoleSupabaseClient } from "@/lib/supabase/service-role";

export type CurrentTenantBranding = {
  logoPath: string | null;
  // Resolved from logoPath - the "school-branding" storage bucket is
  // private (RLS-gated to active tenant members), so logoPath alone (a raw
  // object path like "tenants/{id}/branding/{uuid}.png") is not a usable
  // <img src>. null whenever logoPath is null, or if signing fails (e.g.
  // the object was deleted after the metadata pointer was saved) - callers
  // must treat that identically to "no logo" rather than surfacing an
  // error, since a missing/broken logo should never block rendering the
  // rest of a branded surface.
  logoUrl: string | null;
  accentColor: string | null;
  primaryColor: string | null;
  highlightColor: string | null;
  notificationColor: string | null;
  fontFamily: string | null;
};

// 24 hours, not 1 - a receipt tab is explicitly designed to be opened and
// left open (target="_blank", so print/download doesn't navigate away);
// a short TTL meant the logo could go broken mid-session with no refresh.
const LOGO_SIGNED_URL_TTL_SECONDS = 60 * 60 * 24;

function str(v: unknown): string | null {
  return typeof v === "string" && v.length > 0 ? v : null;
}

function parseBrandingMetadata(metadata: unknown) {
  const branding =
    metadata &&
    typeof metadata === "object" &&
    !Array.isArray(metadata) &&
    (metadata as Record<string, unknown>).branding &&
    typeof (metadata as Record<string, unknown>).branding === "object" &&
    !Array.isArray((metadata as Record<string, unknown>).branding)
      ? ((metadata as Record<string, unknown>).branding as Record<
          string,
          unknown
        >)
      : null;

  return {
    logoPath: str(branding?.logoPath),
    // Backward compat: existing tenants store accentColor only.
    accentColor: str(branding?.accentColor),
    primaryColor: str(branding?.primaryColor),
    highlightColor: str(branding?.highlightColor),
    notificationColor: str(branding?.notificationColor),
    fontFamily: str(branding?.fontFamily),
  };
}

export async function getCurrentTenantBranding(
  tenantId: string,
): Promise<CurrentTenantBranding> {
  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase
    .from("tenants")
    .select("metadata")
    .eq("id", tenantId)
    .maybeSingle();

  if (error) {
    throw new Error("Failed to load tenant branding. Cannot proceed safely.");
  }

  const parsed = parseBrandingMetadata(data?.metadata ?? null);
  let logoUrl: string | null = null;
  if (parsed.logoPath) {
    const { data: signed, error: signError } = await supabase.storage
      .from("school-branding")
      .createSignedUrl(parsed.logoPath, LOGO_SIGNED_URL_TTL_SECONDS);
    if (signError) {
      // Genuinely unexpected (misconfigured bucket, revoked storage
      // policy) is otherwise indistinguishable from "the object was
      // deleted" - both silently degrade to "no logo" for the caller,
      // which is correct UX, but this must not vanish with zero trace.
      console.error(
        `[branding] failed to sign logo URL for tenant ${tenantId}: ${signError.message}`,
      );
    }
    logoUrl = signed?.signedUrl ?? null;
  }

  return { ...parsed, logoUrl };
}

// Story 10.3: the background broadcast-send job has no cookie-based session to
// build a createServerSupabaseClient() from, and service_role has no
// implicit SELECT on public.tenants (see get_tenant_branding_for_send's own
// migration comment, 000138) - reads through that RPC instead of the raw
// table, and signs the logo URL via the service-role storage client, which
// bypasses bucket RLS the same way it bypasses table RLS.
export async function getTenantBrandingForServiceRoleSend(
  tenantId: string,
): Promise<CurrentTenantBranding & { displayName: string }> {
  const supabase = createServiceRoleSupabaseClient();
  const { data: rpcData, error } = await supabase
    .rpc("get_tenant_branding_for_send", { p_tenant_id: tenantId })
    .maybeSingle();

  const data = rpcData as {
    display_name: string;
    branding_metadata: unknown;
  } | null;

  if (error || !data) {
    throw new Error("Failed to load tenant branding. Cannot proceed safely.");
  }

  // Bug fix (live user report, 2026-09-05): get_tenant_branding_for_send
  // (000138) already unwraps one level in SQL - it returns
  // `t.metadata->'branding'` as branding_metadata, i.e. the flat
  // { logoPath, accentColor, ... } object. parseBrandingMetadata expects
  // to be handed the RAW tenants.metadata column and unwrap that ONE
  // level itself (see getCurrentTenantBranding above, which does pass the
  // raw column). Calling it directly on the already-unwrapped
  // branding_metadata made it look for a second, nonexistent nested
  // `.branding` key - every field silently came back null, so every
  // service-role-sent branded email (broadcast, and now the pending-
  // approval notifications) rendered with no logo and the generic
  // default accent color, regardless of what the tenant had configured.
  // Re-wrapping it here reuses parseBrandingMetadata's existing logic
  // instead of duplicating field extraction.
  const parsed = parseBrandingMetadata({ branding: data.branding_metadata });
  let logoUrl: string | null = null;
  if (parsed.logoPath) {
    const { data: signed, error: signError } = await supabase.storage
      .from("school-branding")
      .createSignedUrl(parsed.logoPath, LOGO_SIGNED_URL_TTL_SECONDS);
    if (signError) {
      console.error(
        `[branding] failed to sign logo URL for tenant ${tenantId}: ${signError.message}`,
      );
    }
    logoUrl = signed?.signedUrl ?? null;
  }

  return { ...parsed, logoUrl, displayName: data.display_name };
}
