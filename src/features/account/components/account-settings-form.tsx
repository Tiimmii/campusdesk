"use client";

import { useActionState, useEffect, useRef, useState } from "react";

import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { FeedbackMessage } from "@/components/ui/feedback-message";
import { PendingButton } from "@/components/ui/pending-button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ThemeToggle } from "@/components/theme-toggle";
import { createBrowserSupabaseClient } from "@/lib/supabase/client";
import { getInitials } from "@/lib/utils";
import { isValidHex } from "@/lib/theme/contrast";
import { updateOwnProfile } from "@/features/account/actions";
import { initialOwnProfileUpdateState } from "@/features/account/action-states";
import type { OwnProfileDetails } from "@/features/account/queries";
import { ALLOWED_FONTS } from "@/features/branding/schemas";
import { GOOGLE_FONTS_HREF } from "@/features/branding/font-stacks";
import {
  BrandingPreview,
  ColorSlot,
  isColorAccessible,
  SCHOOL_THEMES,
  ThemeCard,
  type SchoolTheme,
} from "@/features/branding/theme-presets";

const ALLOWED_TYPES = ["image/png", "image/jpeg"];
const MAX_SIZE_BYTES = 2 * 1024 * 1024;

const inputClassName =
  "h-10 rounded-md border border-input bg-background px-3 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring";

function safeFont(v: string | null): (typeof ALLOWED_FONTS)[number] {
  return (ALLOWED_FONTS as ReadonlyArray<string>).includes(v ?? "")
    ? (v as (typeof ALLOWED_FONTS)[number])
    : "Inter";
}

// Best-effort, fire-and-forget cleanup of an avatar path that was uploaded
// to Storage but never (or no longer) persisted to user_profiles.avatar_url
// - mirrors the exact reasoning already established for
// assessment-session-runtime.tsx's autosave-flush-on-unmount: this covers
// client-side route changes, not a hard tab close (which cannot be
// guaranteed to complete a Storage request either way).
function cleanupUnusedAvatarPath(path: string) {
  const supabase = createBrowserSupabaseClient();
  void supabase.storage.from("user-avatars").remove([path]);
}

// Story 8.5, AC2/Resolved Decision 5 - shared by both /[tenantSlug]/account
// and /platform/account, so editing your own profile behaves identically
// regardless of which shell rendered it. authUserId is needed client-side
// for the upload path prefix (users/{authUserId}/avatar/...) - the Storage
// RLS policy (000097_user_avatar_uploads.sql) enforces this same prefix, so
// this is a UX nicety (upload succeeds on the first try, no round trip to
// find out the path was wrong), not the actual security boundary.
export function AccountSettingsForm({
  authUserId,
  revalidateBasePath,
  profile,
  // s12-6 follow-on: only /platform/account passes this - tenant accounts
  // already have real tenant branding (Story 8.2) and this preference only
  // ever applies inside PlatformShell, so rendering it on the tenant-side page
  // would be dead, confusing UI with no effect.
  showPersonalBranding = false,
}: {
  authUserId: string;
  revalidateBasePath: string;
  profile: OwnProfileDetails;
  showPersonalBranding?: boolean;
}) {
  const [state, formAction] = useActionState(
    updateOwnProfile,
    initialOwnProfileUpdateState,
  );
  const error = state.ok === false ? state.error : null;
  const success = state.ok && state.message ? state.message : null;

  // s12-6 follow-on (full theme parity): matches branding-form.tsx's own
  // 4-color + font state shape exactly, reusing the identical SCHOOL_THEMES
  // presets and applyTheme/handleCustomColorChange pattern - not a smaller,
  // inconsistent reimplementation.
  const [primaryColorHex, setPrimaryColorHex] = useState(
    profile.platformPrimaryColorHex ?? "",
  );
  const [accentColorHex, setAccentColorHex] = useState(
    profile.platformAccentColorHex ?? "",
  );
  const [highlightColorHex, setHighlightColorHex] = useState(
    profile.platformHighlightColorHex ?? "",
  );
  const [notificationColorHex, setNotificationColorHex] = useState(
    profile.platformNotificationColorHex ?? "",
  );
  const [fontFamily, setFontFamily] = useState<(typeof ALLOWED_FONTS)[number]>(
    safeFont(profile.platformFontFamily),
  );
  const [selectedThemeId, setSelectedThemeId] = useState<string | null>(
    () =>
      SCHOOL_THEMES.find(
        (t) =>
          t.accentColor === (profile.platformAccentColorHex ?? "") &&
          t.primaryColor === (profile.platformPrimaryColorHex ?? "") &&
          t.highlightColor === (profile.platformHighlightColorHex ?? "") &&
          t.notificationColor ===
            (profile.platformNotificationColorHex ?? "") &&
          t.fontFamily === safeFont(profile.platformFontFamily),
      )?.id ?? null,
  );

  // Load Google Fonts for the live preview while editing (the layout's own
  // <link> only appears once a font is actually saved - this component
  // needs it immediately so the preview reflects an unsaved selection too).
  useEffect(() => {
    if (!showPersonalBranding) return;
    if (document.head.querySelector(`link[href="${GOOGLE_FONTS_HREF}"]`))
      return;
    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = GOOGLE_FONTS_HREF;
    document.head.appendChild(link);
    return () => {
      if (document.head.contains(link)) document.head.removeChild(link);
    };
  }, [showPersonalBranding]);

  function applyTheme(theme: SchoolTheme) {
    setPrimaryColorHex(theme.primaryColor);
    setAccentColorHex(theme.accentColor);
    setHighlightColorHex(theme.highlightColor);
    setNotificationColorHex(theme.notificationColor);
    setFontFamily(theme.fontFamily);
    setSelectedThemeId(theme.id);
  }

  function handleCustomColorChange(
    setter: (v: string) => void,
  ): (v: string) => void {
    return (v: string) => {
      setter(v);
      setSelectedThemeId(null);
    };
  }

  const showPersonalPreview =
    Boolean(accentColorHex) &&
    isValidHex(accentColorHex) &&
    isColorAccessible(accentColorHex);

  const [avatarPath, setAvatarPath] = useState(profile.avatarPath ?? "");
  const [avatarPreviewUrl, setAvatarPreviewUrl] = useState<string | null>(
    profile.avatarUrl,
  );
  const [avatarError, setAvatarError] = useState<string | null>(null);
  const [isUploading, setIsUploading] = useState(false);

  // Code review fix (orphan cleanup, AC1): tracks the last path this
  // component actually knows to be persisted - authoritative source is the
  // Server Action's own success result, not the `profile` prop, which can
  // lag behind a just-completed save until the parent Server Component's
  // revalidatePath-triggered refresh propagates down. Comparing against a
  // possibly-stale prop would risk deleting the avatar that was *just*
  // saved, not an orphan - this ref never has that race.
  const lastPersistedAvatarPathRef = useRef(profile.avatarPath ?? "");
  const avatarPathRef = useRef(avatarPath);
  avatarPathRef.current = avatarPath;

  useEffect(() => {
    if (state.ok) {
      lastPersistedAvatarPathRef.current = state.data.avatarPath ?? "";
    }
  }, [state]);

  // Code review fix (orphan cleanup, AC1): an avatar uploaded this session
  // but never saved (form abandoned, navigated away) previously leaked
  // permanently - nothing ever deleted it, since updateOwnProfile's own
  // cleanup only runs on a successful save. Best-effort delete on unmount
  // if the in-progress path was never actually persisted.
  useEffect(() => {
    return () => {
      const uncommitted = avatarPathRef.current;
      if (uncommitted && uncommitted !== lastPersistedAvatarPathRef.current) {
        cleanupUnusedAvatarPath(uncommitted);
      }
    };
  }, []);

  const displayNameDefault = profile.displayName ?? "";
  const [displayName, setDisplayName] = useState(displayNameDefault);
  const [phone, setPhone] = useState(profile.phone ?? "");
  const [firstName, setFirstName] = useState(profile.firstName ?? "");
  const [lastName, setLastName] = useState(profile.lastName ?? "");

  // Live feedback (2026-09-03): the Save button had no dirty-check at all -
  // clickable indefinitely after a successful save with zero further edits.
  // Mirrors FeeCategoryPaymentPlanRow's lastSaved*/isDirty pattern
  // (project-context.md's UI standard). Baseline for the text fields;
  // avatarPath already has its own equivalent tracking via
  // lastPersistedAvatarPathRef just above.
  const [lastSaved, setLastSaved] = useState({
    displayName: displayNameDefault,
    phone: profile.phone ?? "",
    firstName: profile.firstName ?? "",
    lastName: profile.lastName ?? "",
    primaryColorHex,
    accentColorHex,
    highlightColorHex,
    notificationColorHex,
    fontFamily,
  });

  useEffect(() => {
    if (state.ok) {
      setLastSaved({
        displayName,
        phone,
        firstName,
        lastName,
        primaryColorHex,
        accentColorHex,
        highlightColorHex,
        notificationColorHex,
        fontFamily,
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);

  const isDirty =
    displayName !== lastSaved.displayName ||
    phone !== lastSaved.phone ||
    firstName !== lastSaved.firstName ||
    lastName !== lastSaved.lastName ||
    avatarPath !== lastPersistedAvatarPathRef.current ||
    (showPersonalBranding &&
      (primaryColorHex !== lastSaved.primaryColorHex ||
        accentColorHex !== lastSaved.accentColorHex ||
        highlightColorHex !== lastSaved.highlightColorHex ||
        notificationColorHex !== lastSaved.notificationColorHex ||
        fontFamily !== lastSaved.fontFamily));

  const nameForInitials =
    displayName ||
    [firstName, lastName].filter(Boolean).join(" ") ||
    profile.email ||
    "";

  async function handleAvatarChange(
    event: React.ChangeEvent<HTMLInputElement>,
  ) {
    const file = event.target.files?.[0];
    if (!file) return;

    setAvatarError(null);

    if (!ALLOWED_TYPES.includes(file.type)) {
      setAvatarError("Only PNG and JPG files are accepted.");
      event.target.value = "";
      return;
    }

    if (file.size > MAX_SIZE_BYTES) {
      setAvatarError("File must be under 2 MB.");
      event.target.value = "";
      return;
    }

    const previousObjectUrl = avatarPreviewUrl?.startsWith("blob:")
      ? avatarPreviewUrl
      : null;
    // Code review fix (orphan cleanup, AC1): captured before overwriting -
    // if the path being replaced was itself an uncommitted upload from
    // earlier in this same editing session (the user picked a picture,
    // then picked a different one before saving), it must be cleaned up
    // too, not just the one still tracked when the form eventually
    // unmounts. Comparing to the persisted-path ref (not just "truthy")
    // means the actually-saved picture is never touched by this branch.
    const previousUncommittedPath =
      avatarPath && avatarPath !== lastPersistedAvatarPathRef.current
        ? avatarPath
        : null;
    const preview = URL.createObjectURL(file);
    setAvatarPreviewUrl(preview);
    setIsUploading(true);

    try {
      const supabase = createBrowserSupabaseClient();
      const mimeToExt: Record<string, string> = {
        "image/png": "png",
        "image/jpeg": "jpg",
      };
      const ext = mimeToExt[file.type] ?? "png";
      const path = `users/${authUserId}/avatar/${crypto.randomUUID()}.${ext}`;
      const { data, error: uploadError } = await supabase.storage
        .from("user-avatars")
        .upload(path, file);

      if (uploadError || !data) {
        setAvatarError("Upload failed. Try again.");
        URL.revokeObjectURL(preview);
        // Code review fix: the PREVIOUS blob preview (if any) was never
        // revoked on this failure path, only the new one that failed to
        // upload - a small but real memory leak on repeated failed
        // attempts.
        if (previousObjectUrl) URL.revokeObjectURL(previousObjectUrl);
        setAvatarPreviewUrl(profile.avatarUrl);
      } else {
        setAvatarPath(data.path);
        if (previousObjectUrl) URL.revokeObjectURL(previousObjectUrl);
        if (previousUncommittedPath) {
          cleanupUnusedAvatarPath(previousUncommittedPath);
        }
      }
    } finally {
      setIsUploading(false);
    }
  }

  return (
    <div className="space-y-5">
      <form action={formAction} className="space-y-5">
        <input name="avatarPath" type="hidden" value={avatarPath} />
        <input
          name="revalidateBasePath"
          type="hidden"
          value={revalidateBasePath}
        />
        {/* s12-6 follow-on: only rendered (and therefore only ever present
            in the submitted FormData) when showPersonalBranding is true -
            updateOwnProfile relies on formData.has(...) rather than the
            schema's own empty-string default to decide whether to touch
            these two columns at all, so a tenant-side save (where these
            inputs never exist) can never accidentally clear a color
            preference set from the Platform side. */}
        {showPersonalBranding ? (
          <>
            <input
              name="platformPrimaryColorHex"
              type="hidden"
              value={primaryColorHex}
            />
            <input
              name="platformAccentColorHex"
              type="hidden"
              value={accentColorHex}
            />
            <input
              name="platformHighlightColorHex"
              type="hidden"
              value={highlightColorHex}
            />
            <input
              name="platformNotificationColorHex"
              type="hidden"
              value={notificationColorHex}
            />
            <input name="platformFontFamily" type="hidden" value={fontFamily} />
          </>
        ) : null}

        <div className="space-y-4 rounded-lg border bg-card p-5 shadow-sm">
          <div className="space-y-1">
            <h2 className="text-lg font-semibold">Profile picture</h2>
            <p className="text-sm text-muted-foreground">
              PNG or JPG, up to 2 MB.
            </p>
          </div>
          <div className="flex items-center gap-4">
            <Avatar className="size-16">
              {avatarPreviewUrl ? <AvatarImage src={avatarPreviewUrl} /> : null}
              <AvatarFallback className="text-lg">
                {getInitials(nameForInitials) || "?"}
              </AvatarFallback>
            </Avatar>
            <label className="grid gap-1 text-sm font-medium">
              <span className="sr-only">Upload profile picture</span>
              <input
                accept="image/png,image/jpeg"
                className="text-sm"
                disabled={isUploading}
                onChange={handleAvatarChange}
                type="file"
              />
              {isUploading ? (
                <span className="text-xs text-muted-foreground">
                  Uploading…
                </span>
              ) : null}
              {avatarError ? (
                <span className="text-xs text-destructive">{avatarError}</span>
              ) : null}
              {error?.fieldErrors?.avatarPath?.[0] ? (
                <span className="text-xs text-destructive">
                  {error.fieldErrors.avatarPath[0]}
                </span>
              ) : null}
            </label>
          </div>
        </div>

        <div className="space-y-4 rounded-lg border bg-card p-5 shadow-sm">
          <div className="space-y-1">
            <h2 className="text-lg font-semibold">Account details</h2>
            {profile.email ? (
              <p className="text-sm text-muted-foreground">{profile.email}</p>
            ) : null}
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <label className="grid gap-1 text-sm font-medium">
              Display name
              <input
                className={inputClassName}
                maxLength={160}
                name="displayName"
                onChange={(e) => setDisplayName(e.target.value)}
                value={displayName}
              />
              {error?.fieldErrors?.displayName?.[0] ? (
                <span className="text-xs text-destructive">
                  {error.fieldErrors.displayName[0]}
                </span>
              ) : null}
            </label>
            <label className="grid gap-1 text-sm font-medium">
              Phone
              <input
                className={inputClassName}
                maxLength={40}
                name="phone"
                onChange={(e) => setPhone(e.target.value)}
                value={phone}
              />
              {error?.fieldErrors?.phone?.[0] ? (
                <span className="text-xs text-destructive">
                  {error.fieldErrors.phone[0]}
                </span>
              ) : null}
            </label>
            <label className="grid gap-1 text-sm font-medium">
              First name
              <input
                className={inputClassName}
                maxLength={80}
                name="firstName"
                onChange={(e) => setFirstName(e.target.value)}
                value={firstName}
              />
              {error?.fieldErrors?.firstName?.[0] ? (
                <span className="text-xs text-destructive">
                  {error.fieldErrors.firstName[0]}
                </span>
              ) : null}
            </label>
            <label className="grid gap-1 text-sm font-medium">
              Last name
              <input
                className={inputClassName}
                maxLength={80}
                name="lastName"
                onChange={(e) => setLastName(e.target.value)}
                value={lastName}
              />
              {error?.fieldErrors?.lastName?.[0] ? (
                <span className="text-xs text-destructive">
                  {error.fieldErrors.lastName[0]}
                </span>
              ) : null}
            </label>
          </div>

          {/* Code review fix: previously only rendered when fieldErrors was
              entirely absent, so an error that only populated
              firstName/lastName/avatarPath (every field except
              displayName/phone had no inline element until this same fix)
              showed no feedback anywhere - the form looked like it silently
              did nothing. Always shown alongside any inline field errors
              now, not instead of them. */}
          {error ? (
            <FeedbackMessage tone="error">{error.message}</FeedbackMessage>
          ) : null}
          {success ? (
            <FeedbackMessage tone="success">{success}</FeedbackMessage>
          ) : null}

          {showPersonalBranding ? (
            <div className="space-y-4 rounded-lg border bg-card p-5">
              <div className="space-y-1">
                <h2 className="text-lg font-semibold">Personal branding</h2>
                <p className="text-sm text-muted-foreground">
                  Platform isn&apos;t scoped to any single school, so
                  there&apos;s no tenant to inherit colors from - pick a preset
                  school theme (applies the same coordinated colors and font a
                  school would get) or dial in a fully custom combination. This
                  is just your own view of the platform - other Platform users
                  are unaffected.
                </p>
              </div>

              <Tabs defaultValue="themes">
                <TabsList className="mb-4">
                  <TabsTrigger value="themes">Presets</TabsTrigger>
                  <TabsTrigger value="custom">Custom</TabsTrigger>
                </TabsList>

                <TabsContent value="themes">
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                    {SCHOOL_THEMES.map((theme) => (
                      <ThemeCard
                        isSelected={selectedThemeId === theme.id}
                        key={theme.id}
                        onSelect={() => applyTheme(theme)}
                        theme={theme}
                      />
                    ))}
                  </div>
                </TabsContent>

                <TabsContent value="custom">
                  <div className="grid gap-5 sm:grid-cols-2">
                    <ColorSlot
                      description="Sidebar background"
                      disabled={false}
                      label="Nav background"
                      onChange={handleCustomColorChange(setAccentColorHex)}
                      value={accentColorHex}
                    />
                    <ColorSlot
                      description="Buttons, links, and primary actions"
                      disabled={false}
                      label="Primary color"
                      onChange={handleCustomColorChange(setPrimaryColorHex)}
                      value={primaryColorHex}
                    />
                    <ColorSlot
                      description="Active nav item and selected state"
                      disabled={false}
                      label="Selected / highlight"
                      onChange={handleCustomColorChange(setHighlightColorHex)}
                      value={highlightColorHex}
                    />
                    <ColorSlot
                      description="Notification badges and alert accents"
                      disabled={false}
                      label="Notification color"
                      onChange={handleCustomColorChange(
                        setNotificationColorHex,
                      )}
                      value={notificationColorHex}
                    />
                  </div>

                  <div className="mt-5 space-y-1.5">
                    <p className="text-sm font-medium">Font</p>
                    <select
                      className="h-10 w-full max-w-xs rounded-md border border-input bg-background px-3 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring"
                      onChange={(e) => {
                        setFontFamily(
                          e.target.value as (typeof ALLOWED_FONTS)[number],
                        );
                        setSelectedThemeId(null);
                      }}
                      value={fontFamily}
                    >
                      {ALLOWED_FONTS.map((f) => (
                        <option key={f} value={f}>
                          {f}
                        </option>
                      ))}
                    </select>
                  </div>
                </TabsContent>
              </Tabs>

              {error?.fieldErrors?.platformPrimaryColorHex?.[0] ||
              error?.fieldErrors?.platformAccentColorHex?.[0] ||
              error?.fieldErrors?.platformHighlightColorHex?.[0] ||
              error?.fieldErrors?.platformNotificationColorHex?.[0] ||
              error?.fieldErrors?.platformFontFamily?.[0] ? (
                <FeedbackMessage tone="error">
                  {error.fieldErrors.platformPrimaryColorHex?.[0] ??
                    error.fieldErrors.platformAccentColorHex?.[0] ??
                    error.fieldErrors.platformHighlightColorHex?.[0] ??
                    error.fieldErrors.platformNotificationColorHex?.[0] ??
                    error.fieldErrors.platformFontFamily?.[0]}
                </FeedbackMessage>
              ) : null}

              {showPersonalPreview ? (
                <div className="space-y-2">
                  <p className="text-xs font-medium tracking-wide text-muted-foreground">
                    Preview
                  </p>
                  <BrandingPreview
                    accentColor={accentColorHex || "#E5E7EB"}
                    badgeLabel="AS"
                    fontFamily={fontFamily}
                    highlightColor={highlightColorHex || "#F3F4F6"}
                    notificationColor={notificationColorHex || "#6B7280"}
                    primaryColor={primaryColorHex || "#6B7280"}
                    wordmark="Platform"
                  />
                </div>
              ) : null}
            </div>
          ) : null}

          <PendingButton
            disabled={isUploading || !isDirty}
            pendingLabel="Saving…"
          >
            Save changes
          </PendingButton>
        </div>
      </form>

      <div className="flex items-center justify-between gap-4 rounded-lg border bg-card p-5 shadow-sm">
        <div className="space-y-1">
          <h2 className="text-lg font-semibold">Appearance</h2>
          <p className="text-sm text-muted-foreground">
            Choose light, dark, or match your system setting.
          </p>
        </div>
        <ThemeToggle />
      </div>
    </div>
  );
}
