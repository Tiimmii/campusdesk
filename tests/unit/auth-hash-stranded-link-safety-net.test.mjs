import { readFileSync } from "node:fs";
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

// Live feedback: a real recovery link landed on plain
// "http://localhost:3000/#access_token=...&type=recovery" instead of
// "/auth/callback" - Supabase fell back to site_url (the static marketing
// homepage, a Server Component with no hash-reading code at all) instead of
// honoring the app's redirectTo, which always points at /auth/callback. The
// user was left staring at a page that "does nothing" while holding a
// valid, unconsumed session in the URL hash. AuthHashRedirect is a global
// safety net mounted in the root layout that catches this on any page and
// forwards the hash to /auth/callback, which already knows how to complete
// sign-in / drive a recovery flow to /update-password.

const component = read("src/features/auth/components/auth-hash-redirect.tsx");
const layout = read("src/app/layout.tsx");
const configToml = read("supabase/config.toml");

assert(
  component.includes('"use client"'),
  "AuthHashRedirect must be a client component - it reads window.location.hash",
);
assert(
  component.includes('pathname === "/auth/callback"') &&
    component.includes("return;"),
  "must bail out when already on /auth/callback, or every load of that page would redirect to itself",
);
assert(
  component.includes('hashParams.has("access_token")') &&
    component.includes('hashParams.has("error")'),
  "must catch both the success shape (access_token) and the failure shape (error/error_code) Supabase's /verify endpoint can put in the hash",
);
assert(
  component.includes('"/update-password"') &&
    component.includes('hashParams.get("type") === "recovery"'),
  "a stranded recovery-type hash must still route toward /update-password, not the generic default /platform - the original ?next= query param is lost once Supabase drops to site_url, so this is recovered from the hash's own type field instead",
);
assert(
  component.includes("window.location.replace(`/auth/callback"),
  "must forward to /auth/callback preserving the hash, not just log/ignore it",
);

assert(
  layout.includes("AuthHashRedirect") &&
    layout.includes("<AuthHashRedirect />"),
  "AuthHashRedirect must be mounted in the root layout so it runs on every page, not just one route - site_url can strand the hash on any page depending on what site_url is configured to",
);

// --- config.toml: redirect allow-list broadened, not just exact paths -----

assert(
  configToml.includes('"http://localhost:3000/auth/callback**"') &&
    configToml.includes(
      '',
    ),
  "wildcard redirect entries must be registered alongside the exact ones so a redirectTo with a query string (every redirectTo this app builds includes ?next=...) is unambiguously covered",
);

console.log("Auth hash stranded-link safety net verified.");
