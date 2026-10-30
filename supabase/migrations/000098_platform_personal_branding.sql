-- Story 8.6 follow-on (user-requested mid-review, 2026-08-10): Platform has no
-- tenant to brand (Story 8.2/8.6's own AC1 explicitly excludes tenant
-- branding from Platform - "Platform is not scoped to a single tenant"), so its
-- dashboard chrome previously had no equivalent of a tenant's accentColorHex
-- sidebar rail fill - reported live as the Platform dashboard looking "white
-- all over" next to a branded tenant. Resolution: a lightweight PERSONAL
-- (per-user, not per-tenant) color preference, so each Platform platform user
-- can individually pick their own primary/accent colors for their own
-- session - mirrors the tenant branding model (primaryColor drives the
-- shared --primary token; accentColor fills the sidebar rail) but scoped to
-- the owning user's own row, the same scoping precedent already established
-- for avatar storage in 000097 (a user's identity artifact isn't owned by
-- any tenant).
--
-- No new RLS policy needed - user_profiles' existing Sprint 1 policies
-- (user_profiles_select_self / user_profiles_update_self, both
-- auth_user_id = auth.uid()) are row-level, not column-level, so they
-- already cover these two new columns. No new RPC either, following the
-- exact same Resolved Decision already established in 000097/s12-5: a
-- self-service, non-sensitive, single-row update of the caller's own data
-- does not need a security-definer audit-logged RPC - the authenticated
-- Server Action client plus this existing RLS is the right amount of
-- ceremony.
--
-- CHECK constraints mirror this codebase's established format-validation
-- convention for text columns (tenants_slug_format, permissions_code_format,
-- etc., all in 000001) rather than relying on application-layer validation
-- alone - defense in depth, since Zod validation happens at the Server
-- Action boundary, not inside Postgres.

alter table public.user_profiles
  add column platform_primary_color_hex text,
  add column platform_accent_color_hex text,
  add constraint user_profiles_platform_primary_color_hex_format
    check (platform_primary_color_hex is null or platform_primary_color_hex ~ '^#[0-9A-Fa-f]{6}$'),
  add constraint user_profiles_platform_accent_color_hex_format
    check (platform_accent_color_hex is null or platform_accent_color_hex ~ '^#[0-9A-Fa-f]{6}$');
