import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const read = (path) => fs.readFileSync(path, "utf8");

// Fix (found live, 2026-08-10): every self-service profile save silently
// failed with "permission denied for table user_profiles" because
// updateOwnProfile's UPDATE statement touched columns
// (first_name/last_name/phone, added in s12-5; platform_primary_color_hex/
// platform_accent_color_hex, added in s12-6) that 000012's original
// column-level grant to authenticated never covered - Postgres rejects a
// multi-column UPDATE entirely if even ONE column in the SET list lacks
// privilege. 000099 widened the grant to match. This test exists so the
// next new self-service field added to updateOwnProfile's update payload
// in src/features/account/actions.ts fails a fast, cheap, static check
// instead of silently breaking in production the same way, undetected
// until someone actually clicks Save in a browser.

const GRANT_MIGRATIONS = [
  "supabase/migrations/000012_authenticated_base_grants.sql",
  "supabase/migrations/000099_widen_user_profiles_self_update_columns.sql",
  "supabase/migrations/000100_platform_personal_branding_full_theme.sql",
];

function grantedUserProfilesUpdateColumns() {
  const combined = GRANT_MIGRATIONS.map(read).join("\n");
  const granted = new Set();
  const grantBlockPattern =
    /grant update\s*\(([\s\S]*?)\)\s*on table public\.user_profiles to authenticated/g;
  let match;
  while ((match = grantBlockPattern.exec(combined))) {
    for (const rawColumn of match[1].split(",")) {
      const column = rawColumn.trim();
      if (column) granted.add(column);
    }
  }
  return granted;
}

test("000099/000100 widen user_profiles' authenticated UPDATE column grant to include first_name/last_name/phone (s12-5) and the 5 Platform personal-branding columns (s12-6), on top of 000012's original display_name/avatar_url/updated_at", () => {
  const granted = grantedUserProfilesUpdateColumns();
  for (const column of [
    "display_name",
    "first_name",
    "last_name",
    "phone",
    "avatar_url",
    "platform_primary_color_hex",
    "platform_accent_color_hex",
    "platform_highlight_color_hex",
    "platform_notification_color_hex",
    "platform_font_family",
    "updated_at",
  ]) {
    assert.ok(
      granted.has(column),
      `authenticated should have UPDATE on user_profiles.${column} (found: ${[...granted].join(", ")})`,
    );
  }
});

test("every column updateOwnProfile's single UPDATE statement writes to user_profiles is covered by the combined grant migrations - a new self-service field added here without a matching grant would silently break exactly like this bug did", () => {
  const actionsContent = read("src/features/account/actions.ts");
  const updateBlockMatch = actionsContent.match(
    /\.update\(\{([\s\S]*?)\}\)\s*\n\s*\.eq\("auth_user_id"/,
  );
  assert.ok(updateBlockMatch, "expected to find the .update({...}) call");

  const updateBlock = updateBlockMatch[1];
  // Extract snake_case keys only (object-literal keys like
  // `display_name: ...` or `...personalBrandingUpdate,` - the spread is
  // covered separately by inspecting personalBrandingUpdate's own two
  // possible keys, hardcoded below since they're conditionally assigned,
  // not literal object keys in this block).
  const literalKeys = [...updateBlock.matchAll(/^\s*([a-z][a-z0-9_]*):/gm)].map(
    (m) => m[1],
  );
  const spreadKeys = [
    "platform_primary_color_hex",
    "platform_accent_color_hex",
    "platform_highlight_color_hex",
    "platform_notification_color_hex",
    "platform_font_family",
  ];
  const allWrittenColumns = [...new Set([...literalKeys, ...spreadKeys])];

  assert.ok(
    allWrittenColumns.includes("display_name"),
    "sanity check: expected to find display_name as a literal key",
  );

  const granted = grantedUserProfilesUpdateColumns();
  for (const column of allWrittenColumns) {
    assert.ok(
      granted.has(column),
      `updateOwnProfile writes user_profiles.${column} but no grant migration covers it - this is exactly the bug class 000099 fixed`,
    );
  }
});
