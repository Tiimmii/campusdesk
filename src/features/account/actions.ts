"use server";

import { revalidatePath } from "next/cache";

import { getCurrentProfile } from "@/lib/auth/current-profile";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { fail, ok } from "@/lib/errors/action-result";
import type { OwnProfileUpdateState } from "@/features/account/action-states";
import { updateOwnProfileSchema } from "@/features/account/schemas";

function parseOwnProfileFormData(formData: FormData) {
  return updateOwnProfileSchema.safeParse({
    displayName: formData.get("displayName") ?? "",
    firstName: formData.get("firstName") ?? "",
    lastName: formData.get("lastName") ?? "",
    phone: formData.get("phone") ?? "",
    avatarPath: formData.get("avatarPath") ?? "",
    platformPrimaryColorHex: formData.get("platformPrimaryColorHex") ?? "",
    platformAccentColorHex: formData.get("platformAccentColorHex") ?? "",
    platformHighlightColorHex: formData.get("platformHighlightColorHex") ?? "",
    platformNotificationColorHex: formData.get("platformNotificationColorHex") ?? "",
    platformFontFamily: formData.get("platformFontFamily") ?? "",
  });
}

// Story 8.5, Resolved Decision 3 - this is a self-service, non-sensitive
// mutation (the caller's own display name/phone/avatar), meaningfully
// different from every other mutation in this app (all tenant-scoped,
// cross-user, or otherwise sensitive enough to need an audit-logged RPC).
// user_profiles already has working, narrowly self-scoped RLS from Sprint 1
// (user_profiles_update_self: auth_user_id = auth.uid()) that had simply
// never been exercised - the authenticated server client plus that existing
// policy is the right amount of ceremony here, not a new security-definer
// RPC.
export async function updateOwnProfile(
  _previousState: OwnProfileUpdateState,
  formData: FormData,
): Promise<OwnProfileUpdateState> {
  const parsed = parseOwnProfileFormData(formData);

  if (!parsed.success) {
    return fail("VALIDATION_FAILED", "Check the account details.", {
      fieldErrors: parsed.error.flatten().fieldErrors,
    });
  }

  const profileResult = await getCurrentProfile();

  if (profileResult.status === "unauthenticated") {
    return fail("UNAUTHENTICATED", "Sign in to update your account.");
  }

  if (
    profileResult.status === "missing-profile" ||
    profileResult.status === "disabled-profile"
  ) {
    return fail(
      "PROFILE_REQUIRED",
      "Your account is not available for this action.",
    );
  }

  const { avatarPath, ...profileFields } = parsed.data;
  const authUserId = profileResult.user.id;

  // Bug-class guard, not a hypothetical: getCurrentProfile()'s avatarUrl is
  // already a resolved, signed URL - never the raw storage path this action
  // needs to persist and compare against. A path is only ever trustworthy
  // here if it was genuinely uploaded by this same user (Storage RLS
  // enforces that at upload time), so validate it server-side too -
  // otherwise a crafted form submission could point avatar_url at an
  // arbitrary path string, and resolveAvatarUrl would happily sign whatever
  // is stored there regardless of who "owns" the folder convention.
  //
  // Code review fix: a plain startsWith(`users/${authUserId}/avatar/`)
  // check does not actually bound the remainder of the string - e.g.
  // `users/{authUserId}/avatar/../{otherUserId}/avatar/x` still passes
  // startsWith even though it's not really this user's own object.
  // Matched instead against the exact shape the client-side upload always
  // produces (crypto.randomUUID() + a fixed extension) - authUserId is
  // pinned to the actual caller, not attacker-supplied, and there is no
  // remaining slack in the pattern for a traversal-style suffix.
  const avatarPathPattern = new RegExp(
    `^users/${authUserId}/avatar/[0-9a-fA-F-]{36}\\.(png|jpg)$`,
  );
  if (avatarPath && !avatarPathPattern.test(avatarPath)) {
    return fail("VALIDATION_FAILED", "Check the account details.", {
      fieldErrors: {
        avatarPath: ["That image could not be verified. Try uploading again."],
      },
    });
  }

  const supabase = await createServerSupabaseClient();

  const { data: existing } = await supabase
    .from("user_profiles")
    .select("avatar_url")
    .eq("auth_user_id", authUserId)
    .maybeSingle();
  const previousAvatarPath = (existing?.avatar_url as string | null) ?? null;
  const nextAvatarPath = avatarPath || null;

  // s12-6 follow-on: the personal-branding fields are only rendered on
  // /platform/account (see account-settings-form.tsx's showPersonalBranding
  // prop) - the tenant-side form never includes these hidden inputs at all.
  // Building the update payload from formData.has(...) (not just the
  // schema's own empty-string default) means a tenant-side profile save
  // never silently clears a color preference a user set from the Platform
  // side, for anyone who happens to hold both a tenant membership and
  // Platform platform membership - the schema can't distinguish "field absent
  // from this submission" from "field present but cleared", so this check
  // has to happen here, against the raw formData, not the parsed result.
  const personalBrandingUpdate: Record<string, string | null> = {};
  if (formData.has("platformPrimaryColorHex")) {
    personalBrandingUpdate.platform_primary_color_hex =
      profileFields.platformPrimaryColorHex;
  }
  if (formData.has("platformAccentColorHex")) {
    personalBrandingUpdate.platform_accent_color_hex =
      profileFields.platformAccentColorHex;
  }
  if (formData.has("platformHighlightColorHex")) {
    personalBrandingUpdate.platform_highlight_color_hex =
      profileFields.platformHighlightColorHex;
  }
  if (formData.has("platformNotificationColorHex")) {
    personalBrandingUpdate.platform_notification_color_hex =
      profileFields.platformNotificationColorHex;
  }
  if (formData.has("platformFontFamily")) {
    personalBrandingUpdate.platform_font_family = profileFields.platformFontFamily;
  }

  const { data: updated, error } = await supabase
    .from("user_profiles")
    .update({
      display_name: profileFields.displayName,
      first_name: profileFields.firstName,
      last_name: profileFields.lastName,
      phone: profileFields.phone,
      avatar_url: nextAvatarPath,
      ...personalBrandingUpdate,
    })
    .eq("auth_user_id", authUserId)
    .select(
      "display_name, first_name, last_name, phone, avatar_url, platform_primary_color_hex, platform_accent_color_hex, platform_highlight_color_hex, platform_notification_color_hex, platform_font_family",
    )
    .maybeSingle();

  if (error || !updated) {
    console.error("[account] failed to update own profile", error);
    return fail("INTERNAL_ERROR", "Your account could not be saved.");
  }

  // Old-avatar cleanup (Resolved Decision 2) - delete-after-confirm, not
  // before: only runs once the row update above has actually succeeded, so
  // a failed save never leaves the user with no avatar file at all. Best
  // effort - a failed cleanup leaves one harmless orphaned object, not a
  // user-facing error, since the profile row itself (the source of truth
  // for what's actually displayed) already saved correctly.
  if (
    previousAvatarPath &&
    previousAvatarPath !== nextAvatarPath &&
    previousAvatarPath.startsWith(`users/${authUserId}/avatar/`)
  ) {
    const { error: removeError } = await supabase.storage
      .from("user-avatars")
      .remove([previousAvatarPath]);
    if (removeError) {
      console.error(
        "[account] failed to remove previous avatar object",
        removeError,
      );
    }
  }

  // Code review fix: this hidden field is client-supplied, so validate its
  // shape before handing it to revalidatePath rather than trusting it
  // outright - bounds a crafted submission to at most triggering a
  // redundant revalidation of some tenant-shaped route or /platform (wasted
  // work, not a data leak), instead of an arbitrary unvalidated path.
  const basePath = String(formData.get("revalidateBasePath") ?? "").trim();
  const isValidBasePath =
    basePath === "/platform" || /^\/[a-z0-9]+(?:-[a-z0-9]+)*$/.test(basePath);
  if (isValidBasePath) {
    revalidatePath(basePath);
    revalidatePath(`${basePath}/account`);
  }

  return ok(
    {
      displayName: updated.display_name as string | null,
      firstName: updated.first_name as string | null,
      lastName: updated.last_name as string | null,
      phone: updated.phone as string | null,
      avatarPath: updated.avatar_url as string | null,
      platformPrimaryColorHex: updated.platform_primary_color_hex as string | null,
      platformAccentColorHex: updated.platform_accent_color_hex as string | null,
      platformHighlightColorHex: updated.platform_highlight_color_hex as
        | string
        | null,
      platformNotificationColorHex: updated.platform_notification_color_hex as
        | string
        | null,
      platformFontFamily: updated.platform_font_family as string | null,
    },
    "Account settings saved.",
  );
}
