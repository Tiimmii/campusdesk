import { existsSync, readFileSync } from "node:fs";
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
  "src/features/auth/components/auth-shell.tsx",
  "src/features/auth/components/auth-feedback.tsx",
  "src/features/auth/components/auth-submit-button.tsx",
  "src/app/(auth)/sign-in/page.tsx",
  "src/app/(auth)/recovery/page.tsx",
  "src/app/(auth)/update-password/page.tsx",
];

for (const requiredPath of requiredPaths) {
  assert(existsSync(path.join(root, requiredPath)), `Missing ${requiredPath}`);
}

const signInPage = read("src/app/(auth)/sign-in/page.tsx");
const recoveryPage = read("src/app/(auth)/recovery/page.tsx");
const updatePasswordPage = read("src/app/(auth)/update-password/page.tsx");
const authShell = read("src/features/auth/components/auth-shell.tsx");
const authFeedback = read("src/features/auth/components/auth-feedback.tsx");
const authSubmitButton = read(
  "src/features/auth/components/auth-submit-button.tsx",
);
const pendingButton = read("src/components/ui/pending-button.tsx");
const feedbackMessage = read("src/components/ui/feedback-message.tsx");
const actions = read("src/features/auth/actions.ts");
const authErrorBanner = read(
  "src/features/auth/components/auth-error-banner.tsx",
);

for (const source of [signInPage, recoveryPage, updatePasswordPage]) {
  assert(
    source.includes("AuthShell"),
    "Auth pages should use the shared polished auth shell",
  );
  assert(
    source.includes("AuthFeedback"),
    "Auth pages should use consistent feedback UI",
  );
  assert(
    source.includes("AuthSubmitButton"),
    "Auth pages should use pending submit button UI",
  );
}

for (const token of [
  "auth-experience-shell",
  "auth-experience-card",
  "auth-product-visual",
  "lg:grid-cols-[minmax(380px,0.42fr)_minmax(0,0.58fr)]",
  "CampusDesk",
]) {
  assert(authShell.includes(token), `Auth shell missing token: ${token}`);
}

// Live feedback: the aside's mock "Platform access review" UI card (with its
// "Platform access" eyebrow / "Invited access only" copy) was replaced with
// a real photo (background_image.jpg) as the sign-in illustration. Those
// tokens no longer exist by design - asserting for them would just be
// testing removed content, not a regression.
assert(
  authShell.includes("background_image.jpg") &&
    authShell.includes('className="h-full w-full object-cover"'),
  "Auth shell's illustration panel should render background_image.jpg as a full-bleed cover image",
);

assert(
  authShell.includes("bg-[#115E59]"),
  "Auth shell's form-side logo badge should keep its branded background color",
);
// The aside no longer needs its own dark: variant - it renders a static
// photo, not a themed color block, so there is nothing for a dark-mode
// override to switch. (The old dark:bg-[#7C2D12] was specifically about
// the mock panel's background color, which no longer exists.)
assert(
  !authShell.includes("linear-gradient") &&
    !authShell.includes("radial-gradient"),
  "Auth visual should not be a gradient-only hero",
);

assert(
  authSubmitButton.includes("PendingButton") &&
    authSubmitButton.includes("Signing in") &&
    authSubmitButton.includes("Sending recovery email") &&
    authSubmitButton.includes("Updating password") &&
    pendingButton.includes('"use client"') &&
    pendingButton.includes("useFormStatus") &&
    pendingButton.includes("pending") &&
    pendingButton.includes("aria-disabled") &&
    pendingButton.includes('aria-live="polite"'),
  "Submit buttons should use useFormStatus with accessible pending labels",
);

assert(
  authFeedback.includes("FeedbackMessage") &&
    feedbackMessage.includes('role={isError ? "alert" : undefined}') &&
    feedbackMessage.includes('aria-live={isError ? "assertive" : "polite"}') &&
    authFeedback.includes("auth-feedback-error") &&
    authFeedback.includes("auth-feedback-success"),
  "Auth feedback should provide consistent accessible error and success states",
);

assert(
  signInPage.includes('name="next"') &&
    signInPage.includes("getSafeRedirectPath") &&
    signInPage.includes("signInAction") &&
    // The generic "Invalid email or password." message moved into
    // AuthErrorBanner (client component) so it can be suppressed in favor
    // of a toast when the real failure reason arrives as a Supabase Auth
    // hash-fragment error (e.g. an expired invite link) - see that file.
    authErrorBanner.includes("Invalid email or password.") &&
    signInPage.includes("You have been signed out.") &&
    signInPage.includes("Password updated. Sign in with your new password."),
  "Sign-in behavior and safe messaging should be preserved",
);
assert(
  recoveryPage.includes("requestRecoveryAction") &&
    recoveryPage.includes("Enter a valid email address.") &&
    recoveryPage.includes("Check your email for recovery instructions."),
  "Recovery behavior and privacy-safe messaging should be preserved",
);
assert(
  updatePasswordPage.includes("updatePasswordAction") &&
    updatePasswordPage.includes('name="password"') &&
    updatePasswordPage.includes('name="confirmPassword"') &&
    updatePasswordPage.includes("minLength={8}") &&
    updatePasswordPage.includes("We could not update the password"),
  "Update-password behavior and safe messaging should be preserved",
);

for (const requiredActionToken of [
  "signInWithPassword",
  "resetPasswordForEmail",
  "updateUser",
  "signOut",
  "recordAuthAuditEvent",
  "getSafeRedirectPath",
]) {
  assert(
    actions.includes(requiredActionToken),
    `Auth action changed: ${requiredActionToken}`,
  );
}

// Bug fix: signInAction's post-login fallback used to be hardcoded to
// /platform for every user - a school-tenant user visiting /sign-in directly
// (no explicit `next`) landed on the Platform platform-admin dashboard
// instead of their own tenant. An explicit `next` must still win outright;
// only the no-`next` fallback should be resolved per-user.
assert(
  actions.includes("resolveDefaultLandingPath") &&
    actions.includes("isPlatformMembership") &&
    actions.includes(
      "const fallback = await resolveDefaultLandingPath(supabase, data.user.id);",
    ),
  "signInAction should resolve a per-user default landing path instead of a hardcoded /platform fallback",
);
assert(
  actions.includes('row.tenants?.tenant_type === "school"') &&
    actions.includes("`/${schoolMemberships[0].tenants.slug}`"),
  "resolveDefaultLandingPath should land school-tenant members on their own tenant slug",
);
assert(
  actions.indexOf("const schoolMemberships = rows.filter") <
    actions.indexOf("if (isPlatformMember)"),
  "Platform platform members should still default to /platform, checked after computing both destination sets but before the final school-tenant fallback",
);
// User feedback: a person with 2+ active tenant memberships (school and/or
// Platform) used to land on whichever this function found first, arbitrarily.
// Now routed to a picker instead of guessing.
assert(
  actions.includes("const destinationCount =") &&
    actions.includes("if (destinationCount > 1) {") &&
    actions.includes('return "/choose-workspace";'),
  "resolveDefaultLandingPath must route to /choose-workspace when there is more than one real destination, instead of picking one arbitrarily",
);
assert(
  actions.indexOf("if (destinationCount > 1)") <
    actions.indexOf("if (isPlatformMember) {"),
  "the multi-destination picker check must run before the single-destination fallbacks",
);

// Follow-up bug fix: the sign-in PAGE itself used to default the hidden
// `next` field to "/platform" whenever no `?next=` query param was present,
// which meant every plain visit submitted an EXPLICIT next="/platform" -
// signInAction's own resolveDefaultLandingPath fallback (above) never
// actually ran, since an explicit `next` always takes priority over it.
// Confirmed live: a teacher-only account with zero Platform membership still
// landed on /platform after the first fix, for exactly this reason.
assert(
  signInPage.includes(
    'const next = getSafeRedirectPath(firstParam(params.next), "");',
  ) &&
    !signInPage.includes(
      'getSafeRedirectPath(firstParam(params.next), "/platform")',
    ),
  "Sign-in page must default the next field to empty, not /platform, so signInAction's own fallback resolution actually runs",
);

// Same class of bug in the two failure-retry redirects: a fallback of
// "/platform" there would bake next=/platform into the retry URL after a single
// mistyped password, reintroducing the bug on the very next (successful)
// attempt.
assert(
  (actions.match(/getSafeRedirectPath\(requestedNext, ""\)/g) ?? []).length >=
    2,
  "Both failure-redirect branches should fall back to an empty next, not /platform",
);

for (const forbidden of [
  "sign-up",
  "signup",
  "create account",
  "register",
  "activate membership",
  "invite completion",
  "tenant provisioning",
  "resetPasswordForEmailV2",
  "zustand",
  "redux",
  "Paystack",
  "Inngest",
  "Resend",
]) {
  const combined = [
    signInPage,
    recoveryPage,
    updatePasswordPage,
    authShell,
  ].join("\n");
  assert(
    !new RegExp(forbidden, "i").test(combined),
    `Out-of-scope auth UX term found: ${forbidden}`,
  );
}

console.log("Auth experience verified.");
