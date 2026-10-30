-- Follow-on (user-requested, 2026-08-10): the initial 2-color personal
-- branding preference (000098) didn't match how tenant branding actually
-- works - user wants the exact same picker UX: pick a preset school theme
-- and have multiple coordinated colors (+ font) auto-apply, see a live
-- preview, or dial in a fully custom combination. This widens the personal
-- preference to the same 4-color + font shape tenant branding uses
-- (accent/primary/highlight/notification + fontFamily), reusing the exact
-- same SCHOOL_THEMES preset values (src/features/branding/theme-presets.tsx)
-- as selectable starting points, plus a "Custom theme" tab for any other
-- combination - matching branding-form.tsx's own two-tab UX precisely.
--
-- Same reasoning as 000098/000099: no new RLS (existing self-scoped
-- policies are row-level), no new RPC (self-service, non-sensitive), grant
-- widened alongside the new columns in the same migration this time (not a
-- separate follow-up, since both are known upfront here).

alter table public.user_profiles
  add column platform_highlight_color_hex text,
  add column platform_notification_color_hex text,
  add column platform_font_family text,
  add constraint user_profiles_platform_highlight_color_hex_format
    check (platform_highlight_color_hex is null or platform_highlight_color_hex ~ '^#[0-9A-Fa-f]{6}$'),
  add constraint user_profiles_platform_notification_color_hex_format
    check (platform_notification_color_hex is null or platform_notification_color_hex ~ '^#[0-9A-Fa-f]{6}$'),
  add constraint user_profiles_platform_font_family_allowed
    check (platform_font_family is null or platform_font_family in (
      'Inter', 'Lato', 'Poppins', 'Nunito', 'Raleway', 'Open Sans', 'Merriweather', 'Playfair Display'
    ));

grant update (
  display_name,
  first_name,
  last_name,
  phone,
  avatar_url,
  platform_primary_color_hex,
  platform_accent_color_hex,
  platform_highlight_color_hex,
  platform_notification_color_hex,
  platform_font_family,
  updated_at
) on table public.user_profiles to authenticated;
