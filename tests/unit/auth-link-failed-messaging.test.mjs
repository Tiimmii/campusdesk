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

// Live feedback: a broken/expired/already-used invite or recovery link
// used to redirect to /sign-in?error=invalid - the exact same query param
// signInAction uses for "wrong email/password" - so AuthErrorBanner showed
// the identical, misleading "Invalid email or password" message for both.
// A user testing a real reset-password link this way had no way to tell
// "your link didn't work" from "you mistyped your password."

const callback = read("src/app/auth/callback/page.tsx");
const banner = read("src/features/auth/components/auth-error-banner.tsx");
const authActions = read("src/features/auth/actions.ts");

// --- /auth/callback: all 4 failure paths use the new, distinct param -----

assert(
  (callback.match(/error=link_failed/g) ?? []).length === 4,
  "all four failure paths in /auth/callback (hash error, setSession failure, code-exchange failure, and the no-signal fallback) must use error=link_failed, not error=invalid",
);
assert(
  !callback.includes('"/sign-in?error=invalid') &&
    !callback.includes("`/sign-in?error=invalid"),
  "/auth/callback must not redirect to error=invalid anywhere - that value is reserved for signInAction's own wrong-credentials failure",
);

// --- AuthErrorBanner: link_failed gets its own honest message ------------

assert(
  banner.includes('queryError === "link_failed"') &&
    banner.includes("That link didn&apos;t work"),
  "AuthErrorBanner must render a distinct, honest message for link_failed - not the wrong-credentials copy",
);
assert(
  banner.includes('queryError === "invalid"') &&
    banner.includes("Invalid email or password."),
  "AuthErrorBanner must still show the wrong-credentials message for signInAction's own error=invalid",
);

// --- signInAction's own wrong-credentials path is untouched ---------------

assert(
  (authActions.match(/error=invalid/g) ?? []).length === 4,
  "src/features/auth/actions.ts's four pre-existing error=invalid redirects (signInAction's bad-input and wrong-credentials cases, requestRecoveryAction, updatePasswordAction) must stay unchanged - only /auth/callback's meaning was ambiguous, not these",
);

console.log("Auth link_failed messaging verified.");
