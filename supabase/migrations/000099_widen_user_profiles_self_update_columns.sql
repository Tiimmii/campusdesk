-- Fix (found live, 2026-08-10): self-service profile updates have been
-- broken since the column set they touch outgrew 000012's original
-- column-level grant, and this was never caught because it was never
-- exercised in a real browser until now.
--
-- 000012_authenticated_base_grants.sql intentionally narrowed
-- user_profiles' UPDATE grant to authenticated to exactly three columns
-- (display_name, avatar_url, updated_at) - correct at the time, since that
-- was the entire self-service surface that existed then. Story 8.5 (s12-5)
-- later added first_name/last_name/phone to updateOwnProfile's single
-- UPDATE statement, and this story's own follow-on (s12-6) added
-- platform_primary_color_hex/platform_accent_color_hex - but neither story
-- updated this grant. Postgres rejects an ENTIRE multi-column UPDATE
-- statement if even one column in its SET list lacks privilege (reported
-- generically as "permission denied for table user_profiles", not per
-- column), so every self-service save has been silently failing this whole
-- time - confirmed live via a direct query against
-- information_schema.role_table_grants, which showed authenticated had no
-- privilege on these columns at all.
--
-- This does not touch the original grant's own security intent - email,
-- status, metadata, and deletion-related columns remain deliberately
-- excluded, exactly as 000012's own comment states. Only the columns
-- updateOwnProfile (src/features/account/actions.ts) actually writes are
-- added.

grant update (
  display_name,
  first_name,
  last_name,
  phone,
  avatar_url,
  platform_primary_color_hex,
  platform_accent_color_hex,
  updated_at
) on table public.user_profiles to authenticated;
