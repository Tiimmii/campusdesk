export const CAMPUSDESK_TOKENS = {
  PRIMARY_TEAL: "#0F766E",
  // Lighter teal used as --primary's dark-mode value (globals.css) and by
  // any dark-mode-aware consumer of the brand color outside CSS (e.g. a
  // themed NextTopLoader) - the light-mode PRIMARY_TEAL reads poorly
  // against a dark background (~3.6:1 contrast), this passes comfortably.
  PRIMARY_TEAL_DARK: "#5EEAD4",
  DARK_BG: "#0F172A",
  WHITE: "#FFFFFF",
  ACCESS_AMBER: "#D97706",
  // Darker amber used for --warning's light-mode value (globals.css),
  // code-review fix (s12-1): ACCESS_AMBER itself only reaches a 3.19:1
  // contrast ratio against white, below WCAG AA's 4.5:1 for normal text,
  // so it stays reserved for decorative/large-element use while this is
  // the token for readable small text/badges.
  ACCESS_AMBER_TEXT: "#B45309",
} as const;
