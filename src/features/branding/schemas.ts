import { z } from "zod";

export const ALLOWED_FONTS = [
  "Inter",
  "Lato",
  "Poppins",
  "Nunito",
  "Raleway",
  "Open Sans",
  "Merriweather",
  "Playfair Display",
] as const;

const hexColor = z
  .string()
  .trim()
  .refine(
    (v) => v === "" || /^#[0-9A-Fa-f]{6}$/.test(v),
    "Enter a valid hex color in #RRGGBB format.",
  )
  .default("");

export const updateTenantBrandingSchema = z
  .object({
    tenantId: z.string().uuid("Choose a valid school."),
    tenantSlug: z
      .string()
      .trim()
      .toLowerCase()
      .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Choose a valid school route."),
    logoPath: z
      .string()
      .trim()
      .max(500, "Logo path must be under 500 characters.")
      .optional()
      .default(""),
    accentColor: hexColor,
    primaryColor: hexColor,
    highlightColor: hexColor,
    notificationColor: hexColor,
    fontFamily: z.enum(ALLOWED_FONTS).optional().default("Inter"),
    confirmation: z.literal("confirm-branding-change", {
      message: "Confirm the branding change.",
    }),
  })
  .strict();

export type UpdateTenantBrandingInput = z.infer<
  typeof updateTenantBrandingSchema
>;
