import { ALLOWED_FONTS } from "@/features/branding/schemas";

// A raw branding.fontFamily value (e.g. "Nunito") is just a Google Fonts
// family name - applying it directly as a CSS font-family with no fallback
// and no loaded font file makes the browser silently fall back to its
// generic default (often a serif face), which looks like "branding did
// nothing." Every consumer must both (a) load the font via
// GOOGLE_FONTS_HREF and (b) use resolveFontStack's fallback-inclusive
// value, never the bare branding.fontFamily string.
export const FONT_STACKS: Record<(typeof ALLOWED_FONTS)[number], string> = {
  Inter: "Inter, system-ui, sans-serif",
  Lato: "Lato, system-ui, sans-serif",
  Poppins: "Poppins, system-ui, sans-serif",
  Nunito: "Nunito, system-ui, sans-serif",
  Raleway: "Raleway, system-ui, sans-serif",
  "Open Sans": "'Open Sans', system-ui, sans-serif",
  Merriweather: "Merriweather, Georgia, serif",
  "Playfair Display": "'Playfair Display', Georgia, serif",
};

const GOOGLE_FONT_QUERY_NAMES: Record<(typeof ALLOWED_FONTS)[number], string> =
  {
    Inter: "Inter:wght@400;600",
    Lato: "Lato:wght@400;700",
    Poppins: "Poppins:wght@400;600",
    Nunito: "Nunito:wght@400;600",
    Raleway: "Raleway:wght@400;600",
    "Open Sans": "Open+Sans:wght@400;600",
    Merriweather: "Merriweather:wght@400;700",
    "Playfair Display": "Playfair+Display:wght@400;700",
  };

// One shared stylesheet covering every allowed font, so every branded
// surface (finance dashboard, receipts, admissions portal, the branding
// config preview itself) can request the exact same URL - the browser
// only fetches it once regardless of how many pages reference it.
export const GOOGLE_FONTS_HREF = `https://fonts.googleapis.com/css2?${Object.values(
  GOOGLE_FONT_QUERY_NAMES,
)
  .map((f) => `family=${f}`)
  .join("&")}&display=swap`;

export function resolveFontStack(
  fontFamily: string | null | undefined,
): string | undefined {
  if (!fontFamily) return undefined;
  // A value outside FONT_STACKS (legacy/out-of-enum data) must fall back to
  // "no override" rather than the bare, unfallback'd string - returning the
  // raw name here would reproduce the exact unloaded-font bug this module
  // exists to fix, since GOOGLE_FONTS_HREF only ever loads ALLOWED_FONTS.
  return FONT_STACKS[fontFamily as (typeof ALLOWED_FONTS)[number]];
}
