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
  "src/components/admin/detail-item.tsx",
  "src/components/ui/badge.tsx",
  "src/features/access-requests/platform-access-request-detail.tsx",
  "src/features/access-requests/invitation-recovery-panel.tsx",
  "src/features/access-requests/provisioning-form.tsx",
  "src/features/tenants/platform-tenant-detail.tsx",
  "src/features/tenants/school-tenant-settings.tsx",
];

for (const requiredPath of requiredPaths) {
  assert(existsSync(path.join(root, requiredPath)), `Missing ${requiredPath}`);
}

const detailItem = read("src/components/admin/detail-item.tsx");
const badgePrimitive = read("src/components/ui/badge.tsx");
const accessRequestDetail = read(
  "src/features/access-requests/platform-access-request-detail.tsx",
);
const invitationRecoveryPanel = read(
  "src/features/access-requests/invitation-recovery-panel.tsx",
);
const provisioningForm = read(
  "src/features/access-requests/provisioning-form.tsx",
);
const tenantDetail = read("src/features/tenants/platform-tenant-detail.tsx");
const schoolTenantSettings = read(
  "src/features/tenants/school-tenant-settings.tsx",
);
const packageJson = read("package.json");

// --- Shared DetailItem extraction ---

for (const token of ["function DetailItem", "export { DetailItem }"]) {
  assert(
    detailItem.includes(token),
    `Shared DetailItem primitive missing ${token}`,
  );
}

for (const [label, source] of [
  ["access request detail", accessRequestDetail],
  ["tenant detail", tenantDetail],
  ["school tenant settings", schoolTenantSettings],
]) {
  assert(
    source.includes('from "@/components/admin/detail-item"'),
    `${label} screen must import the shared DetailItem instead of defining its own`,
  );
  assert(
    !source.includes("function DetailItem("),
    `${label} screen must not keep a local duplicate DetailItem definition`,
  );
}

// --- Status pills render through the shared Badge component ---

for (const [label, source] of [
  ["access request detail", accessRequestDetail],
  ["tenant detail", tenantDetail],
  ["school tenant settings", schoolTenantSettings],
  ["invitation recovery panel", invitationRecoveryPanel],
]) {
  assert(
    source.includes('from "@/components/ui/badge"'),
    `${label} screen must import the shared Badge component for status display`,
  );
  assert(
    !/rounded-lg border bg-muted(\/\d+)? px-3 py-2 text-sm font-medium/.test(
      source,
    ),
    `${label} screen must not keep a raw status pill <div> instead of Badge`,
  );
}

assert(
  badgePrimitive.includes("success:"),
  "Badge primitive should expose a success variant reused from the established FeedbackMessage success token",
);
assert(
  schoolTenantSettings.includes(
    'variant={module.isAvailable ? "success" : "muted"}',
  ),
  "Module availability badge should reuse the shared Badge success/muted variants instead of bespoke className strings",
);

// --- Warning callouts consolidated onto the shared FeedbackMessage primitive ---

for (const [label, source] of [
  ["invitation recovery panel", invitationRecoveryPanel],
  ["provisioning form", provisioningForm],
]) {
  assert(
    !source.includes("border-[#F59E0B]/40 bg-[#FFFBEB]"),
    `${label} must not keep a duplicated ad-hoc warning callout instead of FeedbackMessage tone="warning"`,
  );
  assert(
    source.includes('tone="warning"'),
    `${label} should render advisory callouts through FeedbackMessage tone="warning"`,
  );
}

// --- Tenant status dialog shadcn migration ---

for (const token of [
  "DialogContent",
  "DialogHeader",
  "DialogTitle",
  "onOpenChange",
  "previousShowSuccessRef",
]) {
  assert(
    tenantDetail.includes(token),
    `Tenant status dialog shadcn migration missing expected marker: ${token}`,
  );
}

// Story 9.4: the "Platform placeholder dashboard stays a placeholder" block
// that used to live here was removed - that placeholder is now the real
// Platform dashboard (DashboardCard-based, real queries), which is exactly
// what Epic 9 Story 9.4 builds, not a regression of this guardrail's
// original intent.

// --- No new dependency introduced without explicit approval ---

for (const forbiddenDependency of [
  "@radix-ui/react-dialog",
  "@radix-ui/react-alert-dialog",
  "focus-trap-react",
  "tanstack",
  "zustand",
  "redux",
]) {
  assert(
    !packageJson.includes(forbiddenDependency),
    `Unexpected dependency introduced for dialog focus management: ${forbiddenDependency}`,
  );
}

// --- No excluded domain scope introduced ---

const sourceFiles = [
  ...walk("src/app"),
  ...walk("src/components"),
  ...walk("src/features"),
];
// finance is intentionally excluded here as of Sprint 10 (Story 10.1),
// examinations as of Sprint 11 (Story 11.1) — Epic 7 is now in scope;
// parent portals remain deferred.
const createdDomainFiles = sourceFiles.filter((file) =>
  /src\/(app|features)\/.*(parent)/i.test(file),
);
assert(
  createdDomainFiles.length === 0,
  `Out-of-scope domain files created: ${createdDomainFiles.join(", ")}`,
);

console.log("Screen polish consistency patterns verified.");
