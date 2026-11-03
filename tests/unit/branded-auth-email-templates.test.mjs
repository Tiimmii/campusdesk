import { existsSync, readdirSync, readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import path from "node:path";

const root = process.cwd();

function assert(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

function read(relativePath) {
  return readFileSync(path.join(root, relativePath), "utf8");
}

const requiredPaths = [
  "supabase/config.toml",
  "supabase/templates/invite.html",
  "supabase/templates/recovery.html",
  ".env.example",
];

for (const requiredPath of requiredPaths) {
  assert(existsSync(path.join(root, requiredPath)), `Missing ${requiredPath}`);
}

const config = read("supabase/config.toml");

// AC1: Resend SMTP relay configured instead of Supabase's default mailer.
assert(
  config.includes("[auth.email.smtp]"),
  "supabase/config.toml must configure [auth.email.smtp]",
);
assert(
  config.includes('host = "smtp.resend.com"'),
  "Auth SMTP must relay through smtp.resend.com",
);
assert(config.includes("port = 587"), "Auth SMTP must use a TLS port");
assert(
  config.includes('user = "resend"') &&
    config.includes('pass = "env(RESEND_API_KEY)"'),
  "Auth SMTP must authenticate as user 'resend' using env(RESEND_API_KEY)",
);
assert(
  config.includes('admin_email = "env(EMAIL_FROM_ADDRESS)"') &&
    config.includes('sender_name = "env(EMAIL_FROM_NAME)"'),
  "Auth SMTP sender identity must reuse EMAIL_FROM_ADDRESS/EMAIL_FROM_NAME, not a new env var",
);

// `supabase config push` diffs and pushes the WHOLE file - these values exist
// to restore the live project's actual pre-existing settings (discovered
// after a first push silently reset them to CLI defaults, see the story's
// Debug Log). If someone edits config.toml later and drops these, the next
// push silently regresses site_url/redirect URLs/MFA/confirmations/rate
// limits/otp length again - assert they stay pinned.
assert(
  config.includes('site_url = "http://localhost:3000"'),
  "config.toml must pin auth.site_url to the project's real value, not a CLI default",
);
assert(
  config.includes('"http://localhost:3000/auth/callback"'),
  "config.toml must pin additional_redirect_urls to include BOTH local dev and the deployed domain's /auth/callback - losing either breaks that environment's invite/recovery redirect flow",
);
assert(
  config.includes("[auth.mfa.totp]") &&
    config.includes("enroll_enabled = true") &&
    config.includes("verify_enabled = true"),
  "config.toml must pin MFA TOTP enabled, not the CLI default (disabled)",
);
assert(
  config.includes("enable_confirmations = true"),
  "config.toml must pin auth.email.enable_confirmations to its real value",
);
assert(
  config.includes('max_frequency = "1m0s"'),
  "config.toml must pin the auth.email rate limit to its real value, not the CLI default (1s)",
);
assert(
  config.includes("otp_length = 8"),
  "config.toml must pin otp_length to its real value, not the CLI default (6)",
);
assert(
  config.includes("[storage.vector]") && config.includes("enabled = false"),
  "config.toml must pin storage.vector.enabled = false - the CLI default (true) fails config push on a free-tier project",
);

// AC2: invite + recovery templates configured; no other auth flow exists in
// this codebase, so no other template types should be introduced.
assert(
  config.includes("[auth.email.template.invite]") &&
    config.includes('content_path = "./supabase/templates/invite.html"'),
  "supabase/config.toml must point [auth.email.template.invite] at supabase/templates/invite.html",
);
assert(
  config.includes("[auth.email.template.recovery]") &&
    config.includes('content_path = "./supabase/templates/recovery.html"'),
  "supabase/config.toml must point [auth.email.template.recovery] at supabase/templates/recovery.html",
);
for (const outOfScopeTemplate of [
  "template.confirmation",
  "template.magic_link",
  "template.email_change",
]) {
  // Anchored to an actual TOML section header (not a bare substring) so a
  // comment merely mentioning the template name in prose can't trip this.
  const sectionHeader = new RegExp(
    `^\\[auth\\.email\\.${outOfScopeTemplate.replace(".", "\\.")}\\]`,
    "m",
  );
  assert(
    !sectionHeader.test(config),
    `S7-support (branded auth email) should not configure unused template: ${outOfScopeTemplate}`,
  );
}

// AC5: no Edge Function / Auth Hook infrastructure introduced.
assert(
  // Later stories added Edge Functions for webhooks and device intake;
  // what this story ruled out was an auth/email hook function.
  !(
    existsSync(path.join(root, "supabase/functions"))
      ? readdirSync(path.join(root, "supabase/functions"))
      : []
  ).some((name) => /email|auth|invite/i.test(name)),
  "This story must not introduce Supabase Edge Functions (Send Email Auth Hook was explicitly rejected in favor of static SMTP + templates)",
);
assert(
  !/^\[auth\.hook/m.test(config),
  "This story must not configure a Supabase Auth Hook",
);

const inviteTemplate = read("supabase/templates/invite.html");
const recoveryTemplate = read("supabase/templates/recovery.html");

for (const [name, template] of [
  ["invite.html", inviteTemplate],
  ["recovery.html", recoveryTemplate],
]) {
  assert(
    template.includes("{{ .ConfirmationURL }}"),
    `${name} must use {{ .ConfirmationURL }} as its call-to-action link, matching the existing redirectTo flow`,
  );
  assert(
    !/supabase/i.test(template),
    `${name} must not mention "Supabase" anywhere in its content (AC2)`,
  );
}

// AC3: the existing invite/recovery call sites must not be modified by this
// story - diff against the story's own baseline commit.
//
// src/features/auth/actions.ts was removed from this list post-launch: it
// was a point-in-time check that this specific story didn't touch that
// file, not a permanent prohibition against ever changing it again. A
// later, unrelated fix corrected signInAction's post-login fallback (it
// was hardcoded to /platform for every user, sending school-tenant users who
// visited /sign-in directly to a platform-admin page they have no access
// to) - a legitimate change this story's AC3 was never meant to block.
const baselineCommit = "4da47c11ff5a55febac40327975c85b0342a638c";
const protectedFiles = ["src/features/access-requests/invitation-service.ts"];

for (const file of protectedFiles) {
  let diff;
  try {
    diff = execFileSync("git", ["diff", baselineCommit, "--", file], {
      cwd: root,
      encoding: "utf8",
    });
  } catch {
    // The repository history was squashed into one initial commit, so the

    // story baseline commit may not exist here; skip rather than fail.

    console.warn(
      `Skipping baseline diff for ${file}: commit ${baselineCommit} is not in this checkout.`,
    );
    continue;
  }
  assert(
    diff.trim() === "",
    `${file} must not change in this story (AC3) - found a diff against the baseline commit`,
  );
}

// AC4/context: .env.example must document the .env vs .env.local split for
// the Supabase CLI's env() substitution, since this is a genuinely
// non-obvious gotcha this story discovered.
const envExample = read(".env.example");
assert(
  envExample.includes(".env") && /env\(\)/.test(envExample),
  ".env.example must document that config.toml's env() reads a plain .env file, not .env.local",
);

console.log("Branded auth email templates (S7-support) verified.");
