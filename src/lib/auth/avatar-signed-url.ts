import "server-only";

import type { createServerSupabaseClient } from "@/lib/supabase/server";

// Code review fix: originally used the service-role client, isolated in
// this file specifically to keep current-profile.ts (the hot-path identity
// resolver running on every authenticated page) off the service-role
// allowlist. On review, that turned out to be unnecessarily privileged:
// 000097_user_avatar_uploads.sql's user_avatars_select_own RLS policy
// already lets the owning user's own authenticated client read (and sign)
// their own avatar object - getCurrentProfile()/getOwnProfileDetails() only
// ever resolve the CURRENT actor's own avatar, never someone else's, so
// that policy is always sufficient. Takes the caller's already-created
// authenticated client instead of minting a service-role one - narrower
// privilege, and removes the need for either caller to appear in
// tests/unit/audit-foundation.test.mjs's / request-access-flow.test.mjs's
// service-role allowlist at all.
const AVATAR_SIGNED_URL_TTL_SECONDS = 60 * 60 * 24;

export async function resolveAvatarUrl(
  supabase: Awaited<ReturnType<typeof createServerSupabaseClient>>,
  avatarPath: string | null,
): Promise<string | null> {
  if (!avatarPath) return null;
  try {
    const { data, error } = await supabase.storage
      .from("user-avatars")
      .createSignedUrl(avatarPath, AVATAR_SIGNED_URL_TTL_SECONDS);
    if (error) {
      console.error(`[account] failed to sign avatar URL: ${error.message}`);
    }
    return data?.signedUrl ?? null;
  } catch (error) {
    // Code review fix: an uncaught exception here (not just a returned
    // `error` field - e.g. a transient network failure) would previously
    // propagate straight through getCurrentProfile(), crashing every
    // authenticated page's render. A signing failure must only ever
    // degrade to "no avatar" (initials fallback), matching how every other
    // branding/logo field in this app already degrades on failure.
    console.error("[account] unexpected error signing avatar URL", error);
    return null;
  }
}
