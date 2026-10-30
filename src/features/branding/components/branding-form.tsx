"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import { FeedbackMessage } from "@/components/ui/feedback-message";
import { PendingButton } from "@/components/ui/pending-button";
import { createBrowserSupabaseClient } from "@/lib/supabase/client";
import { isValidHex } from "@/lib/theme/contrast";
import {
  initialBrandingUpdateState,
  type BrandingUpdateState,
} from "@/features/branding/action-states";
import { ALLOWED_FONTS } from "@/features/branding/schemas";
import { GOOGLE_FONTS_HREF } from "@/features/branding/font-stacks";
import { updateTenantBranding } from "@/features/branding/actions";
import type { CurrentTenantBranding } from "@/features/branding/queries";
import {
  BrandingPreview,
  ColorSlot,
  isColorAccessible,
  SCHOOL_THEMES,
  ThemeCard,
  type SchoolTheme,
} from "@/features/branding/theme-presets";

const ALLOWED_TYPES = ["image/png", "image/jpeg", "image/svg+xml"];
const MAX_SIZE_BYTES = 2_097_152;

// Code review fix: a plain "Custom logo" / "No logo" pair on both sides of
// the confirm dialog's before/after arrow couldn't distinguish replacing
// one logo with a different one from an unchanged logo - both read as the
// identical, uninformative "Custom logo -> Custom logo", which is exactly
// the most common case (swapping the logo) failing to show that anything
// changed. Comparing the actual paths (not just presence) restores that
// signal without going back to showing the raw, ugly storage path this
// story's own logo-preview fix was written to get away from.
function describeLogoChange(
  previousLogoPath: string | null,
  nextLogoPath: string,
): string {
  if (previousLogoPath === nextLogoPath) {
    return nextLogoPath ? "Custom logo (unchanged)" : "No logo";
  }
  if (previousLogoPath && nextLogoPath) {
    return "Custom logo → Different custom logo";
  }
  return `${previousLogoPath ? "Custom logo" : "No logo"} → ${nextLogoPath ? "Custom logo" : "No logo"}`;
}

function safeFont(v: string | null): (typeof ALLOWED_FONTS)[number] {
  return (ALLOWED_FONTS as ReadonlyArray<string>).includes(v ?? "")
    ? (v as (typeof ALLOWED_FONTS)[number])
    : "Inter";
}

function actionError(state: BrandingUpdateState | undefined) {
  return state?.ok === false ? state.error : null;
}

function actionSuccess(state: BrandingUpdateState | undefined) {
  return state?.ok === true && state.data.tenantId ? state : null;
}

function BrandingSubmitButton({ disabled }: { disabled: boolean }) {
  return (
    <PendingButton disabled={disabled} pendingLabel="Saving branding">
      Save branding
    </PendingButton>
  );
}

export function BrandingForm({
  tenantId,
  tenantSlug,
  currentBranding,
}: {
  tenantId: string;
  tenantSlug: string;
  currentBranding: CurrentTenantBranding;
}) {
  const [state, formAction, isPending] = useActionState(
    updateTenantBranding,
    initialBrandingUpdateState,
  );
  const [isDialogOpen, setIsDialogOpen] = useState(false);
  // The confirmed, saved-in-DB baseline shown in the dialog's before/after
  // diff - updated directly from a successful save's own return value
  // (state.data), never from the currentBranding prop refreshing after
  // revalidatePath. Reading it from the prop would race: the prop refresh
  // arrives asynchronously after the save resolves, and if the user has
  // already picked a *different* theme in that window, the refresh would
  // silently stomp the new selection back to what was just saved.
  const [confirmedBranding, setConfirmedBranding] = useState(currentBranding);
  // Gates BrandingSubmitButton until checked - reset whenever the dialog
  // closes (Cancel, Escape, overlay click, or a successful save) so a
  // reopened dialog always starts unconfirmed again.
  const [confirmChecked, setConfirmChecked] = useState(false);
  const [logoPath, setLogoPath] = useState(currentBranding.logoPath ?? "");
  const [logoPreviewUrl, setLogoPreviewUrl] = useState<string | null>(null);
  const [logoError, setLogoError] = useState<string | null>(null);
  const [isUploading, setIsUploading] = useState(false);
  // Code review fix: currentBranding.logoUrl is a signed URL with a TTL - a
  // broken/expired one previously rendered a permanently broken-image icon
  // instead of degrading to the plain "Logo uploaded." text below it.
  const [currentLogoFailed, setCurrentLogoFailed] = useState(false);
  // Code review fix: without this, a transient failure of one signed URL
  // (a slow network blip, not necessarily an actually-expired URL) left
  // the thumbnail permanently hidden behind "Logo uploaded." even after a
  // fresh, working currentBranding.logoUrl arrived (e.g. after a
  // revalidatePath-triggered prop refresh following a successful save).
  useEffect(() => {
    setCurrentLogoFailed(false);
  }, [currentBranding.logoUrl]);

  const [accentColor, setAccentColor] = useState(
    currentBranding.accentColor ?? "",
  );
  const [primaryColor, setPrimaryColor] = useState(
    currentBranding.primaryColor ?? "",
  );
  const [highlightColor, setHighlightColor] = useState(
    currentBranding.highlightColor ?? "",
  );
  const [notificationColor, setNotificationColor] = useState(
    currentBranding.notificationColor ?? "",
  );
  const [fontFamily, setFontFamily] = useState<(typeof ALLOWED_FONTS)[number]>(
    safeFont(currentBranding.fontFamily),
  );

  // Load Google Fonts for the preview.
  useEffect(() => {
    if (document.head.querySelector(`link[href="${GOOGLE_FONTS_HREF}"]`))
      return;
    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = GOOGLE_FONTS_HREF;
    document.head.appendChild(link);
    return () => {
      if (document.head.contains(link)) document.head.removeChild(link);
    };
  }, []);

  // Detect which preset theme matches current colors (if any).
  const [selectedThemeId, setSelectedThemeId] = useState<string | null>(() => {
    const match = SCHOOL_THEMES.find(
      (t) =>
        t.accentColor === (currentBranding.accentColor ?? "") &&
        t.primaryColor === (currentBranding.primaryColor ?? "") &&
        t.highlightColor === (currentBranding.highlightColor ?? "") &&
        t.notificationColor === (currentBranding.notificationColor ?? "") &&
        t.fontFamily === (currentBranding.fontFamily ?? "Inter"),
    );
    return match?.id ?? null;
  });

  const error = actionError(state);
  const success = actionSuccess(state);
  const confirmationError = error?.fieldErrors?.confirmation?.[0];
  const showError = Boolean(error && !error.fieldErrors);

  const allHexValid =
    (accentColor === "" || isValidHex(accentColor)) &&
    (primaryColor === "" || isValidHex(primaryColor)) &&
    (highlightColor === "" || isValidHex(highlightColor)) &&
    (notificationColor === "" || isValidHex(notificationColor));

  const allHexAccessible =
    (accentColor === "" ||
      !isValidHex(accentColor) ||
      isColorAccessible(accentColor)) &&
    (primaryColor === "" ||
      !isValidHex(primaryColor) ||
      isColorAccessible(primaryColor)) &&
    (highlightColor === "" ||
      !isValidHex(highlightColor) ||
      isColorAccessible(highlightColor)) &&
    (notificationColor === "" ||
      !isValidHex(notificationColor) ||
      isColorAccessible(notificationColor));

  // Live feedback (2026-09-03): the outer "Save branding" button had no
  // dirty-check - confirmedBranding already tracks the last-saved baseline
  // (for the dialog's own before/after diff), so reusing it here just means
  // actually comparing against it, matching FeeCategoryPaymentPlanRow's
  // isDirty pattern (project-context.md's UI standard). The dialog's own
  // BrandingSubmitButton stays gated on confirmChecked alone - it's a
  // one-shot dialog action that closes on success, excluded by that
  // standard's own wording.
  const isDirty =
    logoPath !== (confirmedBranding.logoPath ?? "") ||
    accentColor !== (confirmedBranding.accentColor ?? "") ||
    primaryColor !== (confirmedBranding.primaryColor ?? "") ||
    highlightColor !== (confirmedBranding.highlightColor ?? "") ||
    notificationColor !== (confirmedBranding.notificationColor ?? "") ||
    fontFamily !== safeFont(confirmedBranding.fontFamily);

  const canOpenDialog =
    !isUploading && allHexValid && allHexAccessible && !isPending && isDirty;

  // Close dialog on fresh success, and advance the confirmed baseline to
  // exactly what the action just persisted - not to whatever the
  // currentBranding prop eventually refreshes to (see confirmedBranding's
  // own comment for why that would race with the next local selection).
  const previousShowSuccessRef = useRef(false);
  useEffect(() => {
    const showSuccess = Boolean(success);
    if (showSuccess && !previousShowSuccessRef.current) {
      if (isDialogOpen) {
        setIsDialogOpen(false);
        setConfirmChecked(false);
      }
      if (success) {
        setConfirmedBranding((prev) => ({
          ...prev,
          logoPath: success.data.logoPath,
          accentColor: success.data.accentColor,
          primaryColor: success.data.primaryColor,
          highlightColor: success.data.highlightColor,
          notificationColor: success.data.notificationColor,
          fontFamily: success.data.fontFamily,
        }));
        setLogoPreviewUrl((prev) => {
          if (prev) URL.revokeObjectURL(prev);
          return null;
        });
        setLogoError(null);
      }
    }
    previousShowSuccessRef.current = showSuccess;
  }, [success, isDialogOpen]);

  // Toast on branding save; field errors (VALIDATION_FAILED) stay inline.
  // Non-field errors only toast when the dialog is closed — otherwise the
  // inline FeedbackMessage inside the dialog is already visible.
  const prevStateRef = useRef(initialBrandingUpdateState);
  useEffect(() => {
    if (state === prevStateRef.current) return;
    prevStateRef.current = state;
    if (state.ok && state.data.tenantId) {
      toast.success(state.message ?? "Branding saved.");
    } else if (
      !state.ok &&
      state.error.code !== "VALIDATION_FAILED" &&
      !isDialogOpen
    ) {
      toast.error(state.error.message);
    }
  }, [state, isDialogOpen]);

  function applyTheme(theme: SchoolTheme) {
    setAccentColor(theme.accentColor);
    setPrimaryColor(theme.primaryColor);
    setHighlightColor(theme.highlightColor);
    setNotificationColor(theme.notificationColor);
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

  async function handleFileChange(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;

    setLogoError(null);

    if (!ALLOWED_TYPES.includes(file.type)) {
      setLogoError("Only PNG, JPG, and SVG files are accepted.");
      event.target.value = "";
      return;
    }

    if (file.size > MAX_SIZE_BYTES) {
      setLogoError("File must be under 2 MB.");
      event.target.value = "";
      return;
    }

    if (logoPreviewUrl) URL.revokeObjectURL(logoPreviewUrl);
    const preview = URL.createObjectURL(file);
    setLogoPreviewUrl(preview);
    setIsUploading(true);

    try {
      const supabase = createBrowserSupabaseClient();
      const mimeToExt: Record<string, string> = {
        "image/png": "png",
        "image/jpeg": "jpg",
        "image/svg+xml": "svg",
      };
      const ext = mimeToExt[file.type] ?? "png";
      const path = `tenants/${tenantId}/branding/${crypto.randomUUID()}.${ext}`;
      const { data, error: uploadError } = await supabase.storage
        .from("school-branding")
        .upload(path, file);

      if (uploadError || !data) {
        setLogoError("Upload failed. Try again.");
        URL.revokeObjectURL(preview);
        setLogoPreviewUrl(null);
      } else {
        setLogoPath(data.path);
      }
    } finally {
      setIsUploading(false);
    }
  }

  const showPreview =
    Boolean(accentColor) &&
    isValidHex(accentColor) &&
    isColorAccessible(accentColor);

  return (
    <div className="space-y-5">
      <div className="space-y-4 rounded-lg border p-5">
        <div className="space-y-2">
          <p className="text-sm font-semibold uppercase tracking-normal text-primary">
            Branding
          </p>
          <h2 className="text-xl font-semibold">School logo and theme</h2>
          <p className="max-w-3xl text-sm leading-6 text-muted-foreground">
            Upload a school logo and configure your color theme and typography.
            Changes will appear on tenant surfaces when published.
          </p>
        </div>

        {/* Logo */}
        <div className="space-y-2">
          <p className="text-sm font-medium">School logo</p>
          {logoPreviewUrl ? (
            <div className="flex items-center gap-3">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                alt="School logo preview"
                className="max-h-16 w-auto rounded border bg-muted/30 p-1"
                src={logoPreviewUrl}
              />
              {isUploading ? (
                <span className="text-sm text-muted-foreground">
                  Uploading…
                </span>
              ) : (
                <span className="text-sm text-muted-foreground">Uploaded</span>
              )}
            </div>
          ) : logoPath && currentBranding.logoUrl && !currentLogoFailed ? (
            <div className="flex items-center gap-3">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                alt="Current school logo"
                className="max-h-16 w-auto rounded border bg-muted/30 p-1"
                onError={() => setCurrentLogoFailed(true)}
                src={currentBranding.logoUrl}
              />
              <span className="text-sm text-muted-foreground">
                Current logo
              </span>
            </div>
          ) : logoPath ? (
            <p className="text-sm text-muted-foreground">Logo uploaded.</p>
          ) : (
            <p className="text-sm text-muted-foreground">No logo configured.</p>
          )}
          <input
            accept=".png,.jpg,.jpeg,.svg"
            className="block text-sm text-muted-foreground file:mr-3 file:rounded file:border file:border-input file:bg-background file:px-3 file:py-1 file:text-sm file:font-medium"
            disabled={isUploading || isPending}
            onChange={handleFileChange}
            type="file"
          />
          {logoError ? (
            <FeedbackMessage tone="error">{logoError}</FeedbackMessage>
          ) : null}
        </div>

        {/* Theme */}
        <div className="space-y-4">
          <p className="text-sm font-medium">Color theme and typography</p>

          <Tabs defaultValue="themes">
            <TabsList className="mb-4">
              <TabsTrigger value="themes">School themes</TabsTrigger>
              <TabsTrigger value="custom">Custom theme</TabsTrigger>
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
                  description="Sidebar and top bar background"
                  disabled={isPending}
                  label="Nav background"
                  onChange={handleCustomColorChange(setAccentColor)}
                  value={accentColor}
                />
                <ColorSlot
                  description="Buttons, links, and primary actions"
                  disabled={isPending}
                  label="Primary color"
                  onChange={handleCustomColorChange(setPrimaryColor)}
                  value={primaryColor}
                />
                <ColorSlot
                  description="Active nav item and selected state"
                  disabled={isPending}
                  label="Selected / highlight"
                  onChange={handleCustomColorChange(setHighlightColor)}
                  value={highlightColor}
                />
                <ColorSlot
                  description="Notification badges and alert accents"
                  disabled={isPending}
                  label="Notification color"
                  onChange={handleCustomColorChange(setNotificationColor)}
                  value={notificationColor}
                />
              </div>

              <div className="mt-5 space-y-1.5">
                <p className="text-sm font-medium">Font</p>
                <select
                  className="h-10 w-full max-w-xs rounded-md border border-input bg-background px-3 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring"
                  disabled={isPending}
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

          {/* Live preview — shown only when accent color is set, valid, and WCAG-accessible */}
          {showPreview ? (
            <div className="space-y-2">
              <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide">
                Preview
              </p>
              <BrandingPreview
                accentColor={accentColor || "#E5E7EB"}
                fontFamily={fontFamily}
                highlightColor={highlightColor || "#F3F4F6"}
                notificationColor={notificationColor || "#6B7280"}
                primaryColor={primaryColor || "#6B7280"}
              />
            </div>
          ) : null}
        </div>

        <Button
          disabled={!canOpenDialog}
          onClick={() => {
            previousShowSuccessRef.current = false;
            setIsDialogOpen(true);
          }}
          type="button"
        >
          Save branding
        </Button>
      </div>

      <Dialog
        open={isDialogOpen}
        onOpenChange={(open) => {
          if (!open) setConfirmChecked(false);
          setIsDialogOpen(open);
        }}
      >
        <DialogContent
          onEscapeKeyDown={(e) => {
            if (isPending) e.preventDefault();
          }}
          onInteractOutside={(e) => {
            if (isPending) e.preventDefault();
          }}
          showCloseButton={!isPending}
        >
          <form action={formAction}>
            <input name="tenantId" type="hidden" value={tenantId} />
            <input name="tenantSlug" type="hidden" value={tenantSlug} />
            <input name="logoPath" type="hidden" value={logoPath} />
            <input name="accentColor" type="hidden" value={accentColor} />
            <input name="primaryColor" type="hidden" value={primaryColor} />
            <input name="highlightColor" type="hidden" value={highlightColor} />
            <input
              name="notificationColor"
              type="hidden"
              value={notificationColor}
            />
            <input name="fontFamily" type="hidden" value={fontFamily} />

            <DialogHeader>
              <DialogTitle>Confirm branding change</DialogTitle>
              <DialogDescription>
                Review your changes before saving.
              </DialogDescription>
            </DialogHeader>

            <div className="space-y-4 py-4">
              <div className="space-y-3 rounded-lg border bg-muted/50 p-4 text-sm">
                {/* Logo */}
                <div className="space-y-1">
                  <p className="font-medium">Logo</p>
                  <p className="text-muted-foreground">
                    {describeLogoChange(confirmedBranding.logoPath, logoPath)}
                  </p>
                </div>

                {/* Color comparison */}
                {(
                  [
                    {
                      label: "Nav background",
                      prev: confirmedBranding.accentColor,
                      next: accentColor,
                    },
                    {
                      label: "Primary",
                      prev: confirmedBranding.primaryColor,
                      next: primaryColor,
                    },
                    {
                      label: "Highlight",
                      prev: confirmedBranding.highlightColor,
                      next: highlightColor,
                    },
                    {
                      label: "Notification",
                      prev: confirmedBranding.notificationColor,
                      next: notificationColor,
                    },
                  ] as const
                ).map(({ label, prev, next }) => (
                  <div className="space-y-1" key={label}>
                    <p className="font-medium">{label}</p>
                    <div className="flex items-center gap-2 text-muted-foreground">
                      {prev ? (
                        <div
                          aria-label={`Previous ${label}`}
                          className="h-5 w-5 rounded border"
                          style={{ backgroundColor: prev }}
                        />
                      ) : null}
                      <span className="font-mono text-xs">
                        {prev || "none"}
                      </span>
                      <span>&rarr;</span>
                      {next ? (
                        <div
                          aria-label={`New ${label}`}
                          className="h-5 w-5 rounded border"
                          style={{ backgroundColor: next }}
                        />
                      ) : null}
                      <span className="font-mono text-xs">
                        {next || "none"}
                      </span>
                    </div>
                  </div>
                ))}

                {/* Font */}
                <div className="space-y-1">
                  <p className="font-medium">Font</p>
                  <p className="text-xs text-muted-foreground">
                    {confirmedBranding.fontFamily || "Inter"} &rarr;{" "}
                    {fontFamily}
                  </p>
                </div>
              </div>

              <div className="space-y-2 rounded-lg border bg-muted/50 p-4 text-sm">
                <p className="text-muted-foreground">
                  This will apply immediately and be added to the activity log.
                </p>
                <label className="flex items-start gap-2 text-sm font-medium">
                  <input
                    checked={confirmChecked}
                    className="mt-1 h-4 w-4"
                    name="confirmation"
                    onChange={(e) => setConfirmChecked(e.target.checked)}
                    required
                    type="checkbox"
                    value="confirm-branding-change"
                  />
                  I confirm this branding change.
                </label>
              </div>

              {confirmationError ? (
                <FeedbackMessage tone="error">
                  {confirmationError}
                </FeedbackMessage>
              ) : null}
              {showError && error ? (
                <FeedbackMessage tone="error">{error.message}</FeedbackMessage>
              ) : null}
            </div>

            <DialogFooter>
              <Button
                disabled={isPending}
                onClick={() => {
                  setIsDialogOpen(false);
                  setConfirmChecked(false);
                }}
                type="button"
                variant="outline"
              >
                Cancel
              </Button>
              <BrandingSubmitButton disabled={!confirmChecked} />
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
