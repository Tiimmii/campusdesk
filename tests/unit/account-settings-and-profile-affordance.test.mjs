import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

const root = process.cwd();

function read(relativePath) {
  return readFileSync(path.join(root, relativePath), "utf8");
}

// Story 8.5: "Build a real user profile and account settings experience."
// user_profiles.avatar_url has existed since Sprint 1 (000001) but was
// never used anywhere in the app before this story - no account settings
// page, no avatar upload, no top-bar profile affordance (confirmed during
// this story's own research: ShellTopBar previously rendered only a plain
// actorName text span and a bare "Sign out" link).

test("000097 creates a private user-avatars Storage bucket, self-scoped RLS by auth.uid() (not tenant_id, unlike school-branding), and no schema change to user_profiles (avatar_url already existed)", () => {
  const migration = read("supabase/migrations/000097_user_avatar_uploads.sql");
  assert(
    migration.includes("'user-avatars'"),
    "bucket id should be user-avatars",
  );
  assert(
    /insert into storage\.buckets[\s\S]*?'user-avatars'[\s\S]*?false/.test(
      migration,
    ),
    "user-avatars bucket must be private (public = false), matching every other bucket in this codebase",
  );
  for (const policy of [
    "user_avatars_select_own",
    "user_avatars_insert_own",
    "user_avatars_update_own",
    "user_avatars_delete_own",
  ]) {
    assert(migration.includes(policy), `missing policy: ${policy}`);
  }
  assert(
    migration.includes("(storage.foldername(name))[2] = auth.uid()::text"),
    "RLS should scope by the owning user (auth.uid()), not a tenant_id - a user's avatar isn't owned by any single tenant",
  );
  assert(
    !migration.includes("alter table public.user_profiles"),
    "no schema change expected - avatar_url already existed since Sprint 1",
  );
});

test("current-profile.ts resolves avatar_url to a signed avatarUrl via a dedicated helper, reusing its own already-authenticated client rather than service-role - user_avatars_select_own RLS already permits a user to sign their own avatar, so no elevated privilege is needed here", () => {
  const content = read("src/lib/auth/current-profile.ts");
  assert(
    !content.includes("@/lib/supabase/service-role"),
    "current-profile.ts must not import service-role directly",
  );
  assert(
    content.includes('from "@/lib/auth/avatar-signed-url"'),
    "current-profile.ts should delegate avatar signing to the dedicated helper",
  );
  assert(
    /resolveAvatarUrl\(\s*supabase,/.test(content),
    "should pass its own authenticated client into resolveAvatarUrl, not let the helper mint its own",
  );
  assert(
    content.includes("avatar_url") && content.includes("avatarUrl"),
    "the user_profiles select and the resolved profile shape should both carry avatar_url/avatarUrl",
  );

  const helper = read("src/lib/auth/avatar-signed-url.ts");
  assert(
    !helper.includes("@/lib/supabase/service-role") &&
      !helper.includes("ServiceRoleSupabaseClient"),
    "code review fix: avatar-signed-url.ts should not use service-role at all - it takes the caller's authenticated client instead, since user_avatars_select_own RLS already permits a user to sign their own avatar",
  );
  assert(
    helper.includes("user-avatars") && helper.includes("createSignedUrl"),
    "should sign from the user-avatars bucket",
  );
  assert(
    helper.includes("try {") && helper.includes("} catch (error) {"),
    "code review fix: signing must be wrapped in try/catch - an uncaught exception here would crash getCurrentProfile(), which runs on every authenticated page",
  );
  assert(
    helper.includes("console.error"),
    "a signing failure (returned error or thrown exception) should be logged, not silently swallowed",
  );

  // request-access-flow.test.mjs was never committed to this repository.
  for (const testFile of ["tests/unit/audit-foundation.test.mjs"]) {
    const guardrail = read(testFile);
    assert(
      !guardrail.includes("src/lib/auth/avatar-signed-url.ts"),
      `${testFile}'s service-role allowlist should NOT include avatar-signed-url.ts anymore - it no longer uses service-role`,
    );
  }
});

test("getOwnProfileDetails logs (does not silently swallow) a genuine query failure, and reuses its own authenticated client for avatar signing too", () => {
  const content = read("src/features/account/queries.ts");
  assert(
    content.includes("console.error") &&
      content.includes('"[account] failed to load own profile details"'),
    "a real DB/permissions failure should be logged, not indistinguishable from a legitimately missing profile",
  );
  assert(
    content.includes("resolveAvatarUrl(supabase, avatarPath)"),
    "should pass its own authenticated client into resolveAvatarUrl",
  );
});

test("TenantActorContext.actor carries avatarUrl alongside the existing displayName/email fields, threaded from getCurrentProfile's resolved avatarUrl", () => {
  const content = read("src/lib/tenant/context.ts");
  assert(
    content.includes("avatarUrl: string | null;"),
    "TenantActorContext.actor type should include avatarUrl",
  );
  assert(
    content.includes("avatarUrl: profileResult.profile.avatarUrl,"),
    "actor.avatarUrl should be threaded from profileResult.profile.avatarUrl",
  );
});

test("ShellTopBar replaces the old plain actorName text span + bare Sign out link with a single DropdownMenu-based profile affordance (avatar trigger, name/email label, account settings link, sign out)", () => {
  const content = read("src/components/app-shell/shell-top-bar.tsx");
  assert(
    content.includes("DropdownMenu") && content.includes("<Avatar"),
    "should render a DropdownMenu with an Avatar trigger",
  );
  assert(
    content.includes('href="/sign-out"'),
    "sign out should still link to /sign-out, now inside the dropdown",
  );
  assert(
    content.includes("accountHref"),
    "should accept an accountHref prop for the account settings link",
  );
  assert(
    !content.includes("hidden sm:block text-sm text-muted-foreground truncate"),
    "the old plain actorName text span should be gone, replaced by the dropdown",
  );
});

test("TenantShell and PlatformShell both pass accountHref/actorEmail/actorAvatarUrl into ShellTopBar, pointing at their own shell-appropriate account route", () => {
  const tenantShell = read("src/components/app-shell/tenant-shell.tsx");
  assert(
    tenantShell.includes("accountHref={`/${tenantSlug}/account`}"),
    "TenantShell should link to /{tenantSlug}/account",
  );
  assert(
    tenantShell.includes("actorAvatarUrl={actorAvatarUrl}") &&
      tenantShell.includes("actorEmail={actorEmail}"),
    "TenantShell should forward actorAvatarUrl/actorEmail to ShellTopBar",
  );

  const platformShell = read("src/components/app-shell/platform-shell.tsx");
  assert(
    platformShell.includes('accountHref="/platform/account"'),
    "PlatformShell should link to /platform/account",
  );
  assert(
    platformShell.includes("actorAvatarUrl={actorAvatarUrl}") &&
      platformShell.includes("actorEmail={actorEmail}"),
    "PlatformShell should forward actorAvatarUrl/actorEmail to ShellTopBar",
  );
});

test("updateOwnProfile is a self-scoped Server Action (no service-role, no new RPC) that validates avatarPath ownership server-side and cleans up the previous avatar only after the row update succeeds", () => {
  const content = read("src/features/account/actions.ts");
  assert(content.startsWith('"use server";'), "must be a Server Action file");
  assert(
    !content.includes("@/lib/supabase/service-role") &&
      !content.includes("ServiceRoleSupabaseClient"),
    "updateOwnProfile should use the authenticated client, not service-role - self-scoped RLS already protects this row",
  );
  assert(
    content.includes("createServerSupabaseClient"),
    "should use the authenticated server client",
  );
  assert(
    content.includes("avatarPathPattern.test(avatarPath)"),
    "must validate avatarPath's exact shape server-side (not just a startsWith prefix, which a '..'-bearing string can still satisfy) - a resolved signed URL will happily sign whatever path is stored, regardless of who the folder convention says owns it",
  );
  assert(
    content.includes("${authUserId}") &&
      content.includes("avatarPathPattern = new RegExp("),
    "the validation pattern must pin authUserId to the actual caller, not accept it from input",
  );

  // Ordering guard: the cleanup block (previousAvatarPath check) must
  // appear AFTER the row update's error-handling return, so a failed save
  // never triggers cleanup of a still-in-use avatar.
  const updateIndex = content.indexOf(".update({");
  const errorReturnIndex = content.indexOf(
    'return fail("INTERNAL_ERROR", "Your account could not be saved.");',
  );
  const cleanupIndex = content.indexOf("Old-avatar cleanup");
  assert(updateIndex !== -1 && errorReturnIndex !== -1 && cleanupIndex !== -1);
  assert(
    updateIndex < errorReturnIndex && errorReturnIndex < cleanupIndex,
    "cleanup must be ordered after the update's failure return (delete-after-confirm, not before)",
  );
});

test("both account settings page wrappers render the shared AccountSettingsForm and gate on an authenticated actor for their respective shell", () => {
  const tenantPage = read("src/app/(tenant)/[tenantSlug]/account/page.tsx");
  assert(tenantPage.includes("resolveTenantContextBySlug"));
  assert(tenantPage.includes("<AccountSettingsForm"));
  assert(tenantPage.includes("revalidateBasePath={`/${tenantSlug}`}"));

  const platformPage = read("src/app/(platform)/platform/account/page.tsx");
  assert(platformPage.includes("requireResolvedProfile"));
  assert(platformPage.includes("<AccountSettingsForm"));
  assert(platformPage.includes('revalidateBasePath="/platform"'));
});

test("AccountSettingsForm surfaces a ThemeToggle for appearance preference (AC2/Resolved Decision 6) without duplicating next-themes' own persistence", () => {
  const content = read(
    "src/features/account/components/account-settings-form.tsx",
  );
  assert(
    content.includes('from "@/components/theme-toggle"') &&
      content.includes("<ThemeToggle"),
    "should reuse the existing ThemeToggle, not build new theme persistence",
  );
  assert(
    content.includes("user-avatars") && content.includes(".upload("),
    "should upload client-side to the user-avatars bucket, mirroring branding-form.tsx's established two-step pattern",
  );
});

test("code review fix: a server error always renders somewhere - the generic FeedbackMessage is no longer conditioned on fieldErrors being absent, and firstName/lastName/avatarPath each have their own inline error element too", () => {
  const content = read(
    "src/features/account/components/account-settings-form.tsx",
  );
  assert(
    !content.includes("{error && !error.fieldErrors ?"),
    "the generic error banner must not be suppressed just because fieldErrors exists - that hid errors for fields with no inline element",
  );
  assert(
    content.includes('{error ? (\n            <FeedbackMessage tone="error">'),
    "the generic error banner should render for ANY error, in addition to inline field errors",
  );
  for (const field of ["firstName", "lastName", "avatarPath"]) {
    assert(
      content.includes(`error?.fieldErrors?.${field}?.[0]`),
      `${field} should have its own inline error element - previously only displayName/phone did, so an avatarPath or name error was invisible`,
    );
  }
});

test("code review fix: an avatar uploaded but never saved is cleaned up - on unmount (form abandoned) and when replaced by a second upload before saving, compared against the Server Action's own last-confirmed-saved path, not the possibly-stale profile prop", () => {
  const content = read(
    "src/features/account/components/account-settings-form.tsx",
  );
  assert(
    content.includes("lastPersistedAvatarPathRef"),
    "must track the last actually-persisted path from the action's own result, not just the profile prop (which can lag a successful save until revalidatePath's refresh propagates)",
  );
  assert(
    content.includes("if (state.ok) {") &&
      content.includes(
        "lastPersistedAvatarPathRef.current = state.data.avatarPath",
      ),
    "the persisted-path ref must update from a successful action result",
  );
  assert(
    content.includes("cleanupUnusedAvatarPath"),
    "should have a shared cleanup helper for uncommitted avatar paths",
  );
  assert(
    /return\s*\(\)\s*=>\s*\{\s*const uncommitted = avatarPathRef\.current;/.test(
      content,
    ),
    "unmount cleanup should compare the ref's current avatarPath against the persisted-path ref",
  );
  assert(
    content.includes("previousUncommittedPath"),
    "replacing a picture before saving must also clean up the earlier uncommitted upload, not just the eventually-abandoned one",
  );
});

test("code review fix: revalidateBasePath is validated server-side before being handed to revalidatePath, not trusted outright from a client-supplied hidden field", () => {
  const content = read("src/features/account/actions.ts");
  assert(
    content.includes("isValidBasePath") &&
      content.includes('basePath === "/platform"'),
    "should validate the hidden revalidateBasePath field's shape before use",
  );
  assert(
    !content.includes("if (basePath) {\n    revalidatePath(basePath);"),
    "must not call revalidatePath on the raw, unvalidated client-supplied value",
  );
});

test("code review fix: phone now validates format, matching the same regex/message already established in access-requests/schemas.ts, instead of accepting any string up to 40 chars", () => {
  const content = read("src/features/account/schemas.ts");
  assert(
    content.includes("/^[+()\\d\\s.-]{7,24}$/"),
    "should reuse the established phone regex, not invent a new one",
  );
  assert(
    content.includes('value === "" ||'),
    "phone must stay optional - empty should still be valid",
  );
});
