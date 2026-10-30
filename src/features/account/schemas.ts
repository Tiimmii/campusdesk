import { z } from "zod";

import { ALLOWED_FONTS } from "@/features/branding/schemas";

const optionalTrimmedString = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .default("")
    .transform((value) => (value.length > 0 ? value : null));

// Code review fix: previously accepted any string up to 40 chars with no
// format check - matches the exact regex/message already established for
// phone in access-requests/schemas.ts, applied here as an optional field
// (empty is still valid - a user isn't required to supply a phone number).
const optionalPhone = z
  .string()
  .trim()
  .max(40)
  .optional()
  .default("")
  .refine(
    (value) => value === "" || /^[+()\d\s.-]{7,24}$/.test(value),
    "Enter a valid phone number.",
  )
  .transform((value) => (value.length > 0 ? value : null));

// s12-6 follow-on: same hex shape as updateTenantBrandingSchema's hexColor
// (branding/schemas.ts) - empty string means "no preference", reused
// verbatim rather than re-deriving a slightly different regex.
const optionalHexColor = z
  .string()
  .trim()
  .refine(
    (v) => v === "" || /^#[0-9A-Fa-f]{6}$/.test(v),
    "Enter a valid hex color in #RRGGBB format.",
  )
  .optional()
  .default("")
  .transform((value) => (value.length > 0 ? value : null));

export const updateOwnProfileSchema = z
  .object({
    displayName: optionalTrimmedString(160),
    firstName: optionalTrimmedString(80),
    lastName: optionalTrimmedString(80),
    phone: optionalPhone,
    // Empty string means "no avatar" (cleared or never uploaded) - matches
    // updateTenantBrandingSchema's identical logoPath convention. Always
    // present in the submitted form (mirrors branding-form.tsx's pattern of
    // always including the current/updated path, not just on genuine
    // change), so the Server Action can compare it against the row's
    // existing value to decide whether old-avatar cleanup is needed.
    avatarPath: z.string().trim().max(500).optional().default(""),
    // s12-6 follow-on: Platform-only personal branding preference (000098).
    // Submitted as empty string by the tenant-side form too (it always
    // includes the hidden fields, same as avatarPath above) - harmless,
    // since the Server Action only persists a change when the field is
    // actually present and non-empty, and the account settings page never
    // renders the picker UI outside the Platform context.
    platformPrimaryColorHex: optionalHexColor,
    platformAccentColorHex: optionalHexColor,
    platformHighlightColorHex: optionalHexColor,
    platformNotificationColorHex: optionalHexColor,
    // s12-6 follow-on (full theme parity): empty string means "no
    // preference" (falls back to the default CampusDesk font), matching
    // every other optional field's convention here - not the same shape as
    // updateTenantBrandingSchema's fontFamily (which defaults to "Inter"
    // rather than allowing empty, since a tenant's font is never optional
    // once branding exists at all).
    platformFontFamily: z
      .string()
      .trim()
      .optional()
      .default("")
      .refine(
        (value) =>
          value === "" ||
          (ALLOWED_FONTS as ReadonlyArray<string>).includes(value),
        "Choose a supported font.",
      )
      .transform((value) => (value.length > 0 ? value : null)),
  })
  .strict();

export type UpdateOwnProfileInput = z.infer<typeof updateOwnProfileSchema>;
