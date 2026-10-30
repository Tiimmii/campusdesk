import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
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

function walk(relativeDir) {
  const absoluteDir = path.join(root, relativeDir);
  if (!existsSync(absoluteDir)) {
    return [];
  }

  return readdirSync(absoluteDir).flatMap((entry) => {
    const fullPath = path.join(absoluteDir, entry);
    const stat = statSync(fullPath);
    const relativePath = path.relative(root, fullPath);

    return stat.isDirectory() ? walk(relativePath) : [relativePath];
  });
}

const requiredPaths = [
  "src/components/ui/spinner.tsx",
  "src/components/ui/pending-button.tsx",
  "src/components/ui/feedback-message.tsx",
  "src/components/ui/toast.tsx",
  "src/components/app/loading-states.tsx",
  "tests/unit/global-loading-feedback.test.mjs",
];

for (const requiredPath of requiredPaths) {
  assert(existsSync(path.join(root, requiredPath)), `Missing ${requiredPath}`);
}

const spinner = read("src/components/ui/spinner.tsx");
const pendingButton = read("src/components/ui/pending-button.tsx");
const feedbackMessage = read("src/components/ui/feedback-message.tsx");
const toast = read("src/components/ui/toast.tsx");
const loadingStates = read("src/components/app/loading-states.tsx");
const authSubmitButton = read(
  "src/features/auth/components/auth-submit-button.tsx",
);
const provisioningForm = read(
  "src/features/access-requests/provisioning-form.tsx",
);
const invitationPanel = read(
  "src/features/access-requests/invitation-recovery-panel.tsx",
);
const accessRequestDetail = read(
  "src/features/access-requests/platform-access-request-detail.tsx",
);
const tenantDetail = read("src/features/tenants/platform-tenant-detail.tsx");
const packageJson = read("package.json");

for (const token of [
  "Spinner",
  'role="status"',
  "motion-reduce:animate-none",
  "border-t-transparent",
  "sr-only",
]) {
  assert(spinner.includes(token), `Spinner missing ${token}`);
}

for (const token of [
  '"use client"',
  "useFormStatus",
  "PendingButton",
  "pendingLabel",
  "const isDisabled = Boolean(pending || disabled)",
  "disabled={isDisabled}",
  "aria-disabled={isDisabled}",
  'aria-live="polite"',
  "Spinner",
]) {
  assert(pendingButton.includes(token), `PendingButton missing ${token}`);
}

for (const token of [
  "FeedbackMessage",
  "tone",
  "aria-live",
  'role={isError ? "alert"',
  "text-destructive",
]) {
  assert(feedbackMessage.includes(token), `FeedbackMessage missing ${token}`);
}

for (const token of [
  '"use client"',
  "ToastRegion",
  "Toast",
  'aria-live="polite"',
  "motion-reduce:transition-none",
  "dismiss",
]) {
  assert(toast.includes(token), `Toast primitive missing ${token}`);
}

for (const token of [
  "AccessCheckLoadingState",
  "PlatformDashboardLoadingState",
  "AccessRequestListLoadingState",
  "AccessRequestDetailLoadingState",
  "TenantDetailLoadingState",
  "Skeleton",
  "AdminTableLoadingRows",
  'role="status"',
]) {
  assert(loadingStates.includes(token), `Loading states missing ${token}`);
}

for (const text of [
  "Loading Platform...",
  "Loading page...",
  "Checking access.",
  "Loading access requests.",
  "Loading request detail.",
  "Loading tenant detail.",
]) {
  const offenders = walk("src").filter((filePath) =>
    read(filePath).includes(text),
  );
  assert(
    offenders.length === 0,
    `Generic loading text remains for ${text}: ${offenders.join(", ")}`,
  );
}

for (const [label, source] of [
  ["auth submit button", authSubmitButton],
  ["provisioning form", provisioningForm],
  ["invitation panel", invitationPanel],
  ["access request detail", accessRequestDetail],
  ["tenant detail", tenantDetail],
]) {
  assert(
    source.includes("PendingButton"),
    `${label} should use shared PendingButton`,
  );
}

for (const [label, source] of [
  ["provisioning form", provisioningForm],
  ["invitation panel", invitationPanel],
  ["access request detail", accessRequestDetail],
  ["tenant detail", tenantDetail],
]) {
  assert(
    source.includes("FeedbackMessage"),
    `${label} should use shared FeedbackMessage`,
  );
}

for (const forbidden of ["zustand", "redux", "@radix-ui/react-toast"]) {
  assert(
    !packageJson.includes(forbidden),
    `Unexpected dependency introduced: ${forbidden}`,
  );
}

for (const forbiddenDir of [
  // finance is intentionally excluded here as of Sprint 10 (Story 10.1),
  // examinations as of Sprint 11 (Story 11.1) — Epic 7 is now in scope;
  // parent/student remain deferred.
  "src/app/(parent)",
  "src/app/(student)",
]) {
  assert(
    !existsSync(path.join(root, forbiddenDir)),
    `Out-of-scope domain workflow exists: ${forbiddenDir}`,
  );
}
