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
  "src/components/ui/table.tsx",
  "src/components/ui/badge.tsx",
  "src/components/ui/skeleton.tsx",
  "src/components/admin/admin-table.tsx",
  "src/components/admin/admin-table-toolbar.tsx",
  "src/components/admin/admin-table-pagination.tsx",
  "src/components/admin/admin-table-empty-state.tsx",
  "src/components/admin/admin-row-actions.tsx",
  "src/features/access-requests/platform-access-request-table.tsx",
];

for (const requiredPath of requiredPaths) {
  assert(existsSync(path.join(root, requiredPath)), `Missing ${requiredPath}`);
}

const tablePrimitive = read("src/components/ui/table.tsx");
const badgePrimitive = read("src/components/ui/badge.tsx");
const skeletonPrimitive = read("src/components/ui/skeleton.tsx");
const adminTable = read("src/components/admin/admin-table.tsx");
const adminToolbar = read("src/components/admin/admin-table-toolbar.tsx");
const adminPagination = read("src/components/admin/admin-table-pagination.tsx");
const adminEmptyState = read(
  "src/components/admin/admin-table-empty-state.tsx",
);
const adminRowActions = read("src/components/admin/admin-row-actions.tsx");
const accessRequestTable = read(
  "src/features/access-requests/platform-access-request-table.tsx",
);
const accessRequestRoute = read(
  "src/app/(platform)/platform/access-requests/page.tsx",
);
const accessRequestFilters = read(
  "src/features/access-requests/platform-filters.ts",
);
const accessRequestQueries = read(
  "src/features/access-requests/platform-queries.ts",
);
// The actual .from("access_requests") query shape (pagination, count) now
// lives here, shared between the server-rendered initial load and the
// client-side refetch used for search/filter/pagination (see
// platform-queries.ts / use-platform-access-request-list.ts) - same split applied
// to Staff/Student/Guardian/Prospect this session.
const accessRequestListQuery = read(
  "src/features/access-requests/platform-access-request-list-query.ts",
);
const packageJson = read("package.json");

for (const token of [
  "Table",
  "TableHeader",
  "TableBody",
  "TableRow",
  "TableHead",
  "TableCell",
  "forwardRef",
  "cn(",
  "<table",
]) {
  assert(tablePrimitive.includes(token), `Table primitive missing ${token}`);
}

for (const token of ["Badge", "badgeVariants", "VariantProps", "text-"]) {
  assert(badgePrimitive.includes(token), `Badge primitive missing ${token}`);
}

for (const token of ["Skeleton", "animate-pulse", "prefers-reduced-motion"]) {
  assert(
    skeletonPrimitive.includes(token),
    `Skeleton primitive missing ${token}`,
  );
}

for (const token of [
  "AdminTableShell",
  "AdminTableScrollArea",
  "AdminTableLoadingRows",
  "AdminTableBulkActionsPlaceholder",
  "Table",
  "Skeleton",
  "aria-hidden",
]) {
  assert(adminTable.includes(token), `Admin table pattern missing ${token}`);
}

for (const token of [
  "AdminTableToolbar",
  "search",
  "filters",
  "actions",
  "bulkActions",
]) {
  assert(
    adminToolbar.includes(token),
    `Admin toolbar pattern missing ${token}`,
  );
}

for (const token of [
  "AdminTablePagination",
  "aria-label",
  "Previous",
  "Next",
  "disabled",
]) {
  assert(
    adminPagination.includes(token),
    `Admin pagination pattern missing ${token}`,
  );
}

for (const token of [
  "AdminTableEmptyState",
  "colSpan",
  "title",
  "description",
  "action",
]) {
  assert(
    adminEmptyState.includes(token),
    `Admin empty-state pattern missing ${token}`,
  );
}

for (const token of [
  "AdminRowActions",
  "AdminRowAction",
  "available",
  "disabledReason",
  "aria-disabled",
  "aria-describedby",
  "disabled-reason",
]) {
  assert(
    adminRowActions.includes(token),
    `Admin row action pattern missing ${token}`,
  );
}
assert(
  !adminRowActions.includes("title={action.disabledReason}"),
  "Disabled row action explanations should not rely on title-only text",
);

for (const token of [
  "@/components/admin/admin-table",
  "@/components/admin/admin-table-toolbar",
  "@/components/admin/admin-table-pagination",
  "@/components/admin/admin-table-empty-state",
  "@/components/admin/admin-row-actions",
  "@/components/ui/badge",
  "AdminTableShell",
  "AdminTableToolbar",
  "AdminTablePagination",
  "AdminTableEmptyState",
  "AdminRowActions",
  "AdminTableBulkActionsPlaceholder",
  "School name",
  "Contact",
  "Email",
  "School type",
  "Students",
  "Modules",
  "Submitted",
  "Status",
  "Search",
  "All statuses",
  "No access requests found",
  "/platform/access-requests/",
]) {
  assert(
    accessRequestTable.includes(token),
    `Access request table missing shared pattern or preserved token: ${token}`,
  );
}

// "Previous"/"Next" now live in the shared AdminTablePagination/Pagination
// primitives (verified above via adminPagination), not duplicated as inline
// JSX in each caller - the access-request table delegates numbered
// pagination entirely to AdminTablePagination via onPageChange.
assert(
  accessRequestTable.includes("onPageChange"),
  "Access request table should delegate pagination navigation to AdminTablePagination via onPageChange",
);

for (const token of [
  "parseAccessRequestListParams",
  "accessRequestListHref",
  "URLSearchParams",
  "pageSize",
  "status",
  "search",
]) {
  assert(
    accessRequestFilters.includes(token),
    `Access request filters lost URL-backed behavior: ${token}`,
  );
}

assert(
  accessRequestRoute.indexOf("const actor = await requirePlatformActor") <
    accessRequestRoute.indexOf("const list = await listPlatformAccessRequests"),
  "Platform queue must authorize before loading list data",
);
assert(
  accessRequestQueries.includes('import "server-only";') &&
    accessRequestQueries.includes("createServerSupabaseClient") &&
    accessRequestListQuery.includes(".range(") &&
    accessRequestListQuery.includes('count: "exact"'),
  "Platform query helper must remain server-owned (for detail/auth-sensitive reads) and paginated (in the shared list-query module)",
);

for (const forbidden of [
  "createServiceRoleSupabaseClient",
  ".insert(",
  ".update(",
  ".delete(",
  ".upsert(",
  "recordAuditEvent",
  "inviteUser",
]) {
  assert(
    !accessRequestQueries.includes(forbidden),
    `Platform list query should not introduce mutation or service-role behavior: ${forbidden}`,
  );
}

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

for (const forbiddenDependency of [
  "@tanstack/react-table",
  "tanstack",
  "zustand",
  "redux",
  "@reduxjs",
  "@radix-ui/react-dropdown-menu",
]) {
  assert(
    !packageJson.includes(forbiddenDependency),
    `Unexpected dependency introduced: ${forbiddenDependency}`,
  );
}

console.log("Shared admin UI patterns verified.");
