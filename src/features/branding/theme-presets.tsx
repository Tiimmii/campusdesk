"use client";

import { cn } from "@/lib/utils";
import { isValidHex, meetsWcagAA, contrastRatio } from "@/lib/theme/contrast";
import { CAMPUSDESK_TOKENS } from "@/lib/theme/tokens";
import { FeedbackMessage } from "@/components/ui/feedback-message";
import { ALLOWED_FONTS } from "@/features/branding/schemas";
import { FONT_STACKS } from "@/features/branding/font-stacks";

// s12-6 follow-on: extracted verbatim from branding-form.tsx (Story 4.5) so
// Platform's personal branding picker (account-settings-form.tsx) can present
// the exact same theme-picker/preview experience tenant branding does -
// same 8 presets, same custom-color-slot UX, same live preview widget -
// rather than reinventing a smaller, inconsistent version. branding-form.tsx
// now imports from here instead of defining these locally; behavior is
// unchanged for the tenant side.

export type SchoolTheme = {
  id: string;
  name: string;
  description: string;
  accentColor: string;
  primaryColor: string;
  highlightColor: string;
  notificationColor: string;
  fontFamily: (typeof ALLOWED_FONTS)[number];
};

export const SCHOOL_THEMES: SchoolTheme[] = [
  {
    id: "ocean-teal",
    name: "Ocean Teal",
    description: "Calm and trustworthy",
    accentColor: "#0F766E",
    primaryColor: "#0369A1",
    highlightColor: "#CFFAFE",
    notificationColor: "#DC2626",
    fontFamily: "Inter",
  },
  {
    id: "royal-blue",
    name: "Royal Blue",
    description: "Classic and professional",
    accentColor: "#1E3A5F",
    primaryColor: "#1D4ED8",
    highlightColor: "#DBEAFE",
    notificationColor: "#DC2626",
    fontFamily: "Inter",
  },
  {
    id: "forest-green",
    name: "Forest Green",
    description: "Natural and refreshing",
    accentColor: "#14532D",
    primaryColor: "#15803D",
    highlightColor: "#DCFCE7",
    notificationColor: "#DC2626",
    fontFamily: "Nunito",
  },
  {
    id: "deep-violet",
    name: "Deep Violet",
    description: "Premium and academic",
    accentColor: "#2D1B69",
    primaryColor: "#6D28D9",
    highlightColor: "#EDE9FE",
    notificationColor: "#DC2626",
    fontFamily: "Poppins",
  },
  {
    id: "crimson",
    name: "Crimson",
    description: "Traditional and bold",
    accentColor: "#7C0A14",
    primaryColor: "#B91C1C",
    highlightColor: "#FEE2E2",
    notificationColor: "#D97706",
    fontFamily: "Merriweather",
  },
  {
    id: "midnight",
    name: "Midnight",
    description: "Sleek and modern",
    accentColor: "#0F172A",
    primaryColor: "#1D4ED8",
    highlightColor: "#EFF6FF",
    notificationColor: "#7C3AED",
    fontFamily: "Inter",
  },
  {
    id: "warm-amber",
    name: "Warm Amber",
    description: "Energetic and welcoming",
    accentColor: "#1C1917",
    primaryColor: "#B45309",
    highlightColor: "#FEF3C7",
    notificationColor: "#DC2626",
    fontFamily: "Raleway",
  },
  {
    id: "rose",
    name: "Rose",
    description: "Vibrant and creative",
    accentColor: "#881337",
    primaryColor: "#9D174D",
    highlightColor: "#FCE7F3",
    notificationColor: "#D97706",
    fontFamily: "Poppins",
  },
];

export function getTextColor(hex: string): string {
  if (!hex || !/^#[0-9A-Fa-f]{6}$/.test(hex)) return "#FFFFFF";
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  const perceived = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return perceived > 0.5 ? "#1F2937" : "#FFFFFF";
}

export function isColorAccessible(hex: string): boolean {
  return (
    meetsWcagAA(hex, CAMPUSDESK_TOKENS.WHITE, true) ||
    meetsWcagAA(hex, CAMPUSDESK_TOKENS.DARK_BG, true)
  );
}

export function formatContrastInfo(hex: string): string {
  const onWhite = contrastRatio(hex, CAMPUSDESK_TOKENS.WHITE).toFixed(2);
  const onDark = contrastRatio(hex, CAMPUSDESK_TOKENS.DARK_BG).toFixed(2);
  return `On white: ${onWhite}:1 · On dark: ${onDark}:1`;
}

export function ColorSwatch({
  color,
  size = "sm",
}: {
  color: string;
  size?: "sm" | "lg";
}) {
  const dim = size === "lg" ? "h-6 w-6" : "h-5 w-5";
  return (
    <div
      className={cn(dim, "rounded-full border border-black/10")}
      style={{ backgroundColor: color || "#E5E7EB" }}
    />
  );
}

export function ThemeCard({
  theme,
  isSelected,
  onSelect,
}: {
  theme: SchoolTheme;
  isSelected: boolean;
  onSelect: () => void;
}) {
  return (
    <button
      className={cn(
        "rounded-xl border-2 p-3 text-left transition-all hover:border-primary/50",
        isSelected
          ? "border-primary ring-2 ring-primary ring-offset-2"
          : "border-border",
      )}
      onClick={onSelect}
      type="button"
    >
      <div className="mb-2 flex gap-1.5">
        <ColorSwatch color={theme.accentColor} size="lg" />
        <ColorSwatch color={theme.primaryColor} size="lg" />
        <ColorSwatch color={theme.highlightColor} size="lg" />
        <ColorSwatch color={theme.notificationColor} size="lg" />
      </div>
      <p className="text-sm font-semibold leading-tight">{theme.name}</p>
      <p className="mt-0.5 text-xs text-muted-foreground">
        {theme.description}
      </p>
      <p className="mt-1 text-[10px] text-muted-foreground/70">
        {theme.fontFamily}
      </p>
    </button>
  );
}

type ColorSlotProps = {
  label: string;
  description: string;
  value: string;
  onChange: (v: string) => void;
  disabled: boolean;
};

export function ColorSlot({
  label,
  description,
  value,
  onChange,
  disabled,
}: ColorSlotProps) {
  const hexValid = value === "" || isValidHex(value);
  const hexAccessible = value === "" || !hexValid || isColorAccessible(value);

  return (
    <div className="space-y-1.5">
      <div>
        <p className="text-sm font-medium">{label}</p>
        <p className="text-xs text-muted-foreground">{description}</p>
      </div>
      <div className="flex items-center gap-2">
        <input
          aria-label={`${label} color picker`}
          className="h-9 w-9 cursor-pointer rounded border border-input bg-background p-0.5"
          disabled={disabled}
          onChange={(e) => onChange(e.target.value.toUpperCase())}
          type="color"
          value={value && isValidHex(value) ? value : "#0F766E"}
        />
        <input
          className="h-9 w-36 rounded-md border border-input bg-background px-3 font-mono text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring"
          disabled={disabled}
          maxLength={7}
          onChange={(e) => onChange(e.target.value)}
          placeholder="#000000"
          type="text"
          value={value}
        />
        {value && hexValid ? <ColorSwatch color={value} /> : null}
      </div>
      {value && !hexValid ? (
        <FeedbackMessage tone="error">
          Enter a valid hex color (#RRGGBB).
        </FeedbackMessage>
      ) : value && hexValid && !hexAccessible ? (
        <p className="text-xs text-amber-600">
          Low contrast — {formatContrastInfo(value)}
        </p>
      ) : value && hexValid && hexAccessible ? (
        <p className="text-xs text-muted-foreground">
          {formatContrastInfo(value)}
        </p>
      ) : null}
    </div>
  );
}

export function BrandingPreview({
  accentColor,
  primaryColor,
  highlightColor,
  notificationColor,
  fontFamily,
  wordmark = "Greenfield Academy",
  badgeLabel = "S",
}: {
  accentColor: string;
  primaryColor: string;
  highlightColor: string;
  notificationColor: string;
  fontFamily: string;
  wordmark?: string;
  badgeLabel?: string;
}) {
  const fontStack =
    FONT_STACKS[fontFamily as (typeof ALLOWED_FONTS)[number]] ?? fontFamily;
  const navText = getTextColor(accentColor);
  const primaryText = getTextColor(primaryColor);
  const notifText = getTextColor(notificationColor);
  const navItems = ["Dashboard", "Students", "Staff", "Reports"];

  return (
    <div
      aria-hidden="true"
      className="overflow-hidden rounded-xl border shadow-md text-xs"
      style={{ fontFamily: fontStack }}
    >
      {/* Top bar */}
      <div
        className="flex items-center gap-2 px-4 py-2.5"
        style={{ backgroundColor: accentColor }}
      >
        <div
          className="flex h-6 w-6 items-center justify-center rounded-md text-[10px] font-bold"
          style={{ backgroundColor: primaryColor, color: primaryText }}
        >
          {badgeLabel}
        </div>
        <span className="font-semibold" style={{ color: navText }}>
          {wordmark}
        </span>
      </div>
      {/* Body */}
      <div className="flex" style={{ minHeight: "120px" }}>
        {/* Sidebar */}
        <div
          className="w-32 space-y-0.5 p-2"
          style={{ backgroundColor: accentColor }}
        >
          {navItems.map((item, i) => (
            <div
              key={item}
              className="flex items-center gap-1.5 rounded-md px-2 py-1.5 text-[11px]"
              style={
                i === 0
                  ? {
                      backgroundColor: highlightColor,
                      color: "#1F2937",
                      fontWeight: 600,
                    }
                  : { color: navText, opacity: 0.75 }
              }
            >
              <div
                className="h-2.5 w-2.5 rounded-sm"
                style={
                  i === 0
                    ? { backgroundColor: primaryColor }
                    : { backgroundColor: navText, opacity: 0.4 }
                }
              />
              {item}
            </div>
          ))}
        </div>
        {/* Content */}
        <div className="flex-1 space-y-2.5 bg-background p-3">
          <div className="flex items-center justify-between">
            <p className="text-[11px] font-semibold">Students</p>
            <span
              className="flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[9px] font-bold"
              style={{ backgroundColor: notificationColor, color: notifText }}
            >
              12
            </span>
          </div>
          <div className="space-y-1.5">
            <div className="h-1.5 rounded-full bg-muted" />
            <div className="h-1.5 w-3/4 rounded-full bg-muted" />
            <div className="h-1.5 w-1/2 rounded-full bg-muted" />
          </div>
          <div className="flex gap-1.5 pt-1">
            <button
              className="rounded-md px-2.5 py-1 text-[10px] font-semibold"
              style={{ backgroundColor: primaryColor, color: primaryText }}
              tabIndex={-1}
              type="button"
            >
              Add student
            </button>
            <button
              className="rounded-md border px-2.5 py-1 text-[10px] font-semibold text-muted-foreground"
              tabIndex={-1}
              type="button"
            >
              Export
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
