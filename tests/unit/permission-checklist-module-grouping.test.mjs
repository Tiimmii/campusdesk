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

// Live user request (2026-09-05): browsing a flat, alphabetical-by-code
// permission list made it hard to find a specific permission - both the
// custom-role permission checklist (propose + edit forms) and the standard
// role-template matrix now group permissions by their owning module's
// display name ("Records", "Examinations", etc.) instead.

const customRolesQueriesSource = read(
  "src/features/custom-roles/custom-roles-queries.ts",
);
const permissionGroupingSource = read(
  "src/features/custom-roles/permission-grouping.ts",
);
const rolePermissionsQueriesSource = read(
  "src/features/role-permissions/queries.ts",
);
const proposalFormSource = read(
  "src/features/custom-roles/components/custom-role-proposal-form.tsx",
);
const editFormSource = read(
  "src/features/custom-roles/components/custom-role-edit-form.tsx",
);
const matrixSource = read(
  "src/features/role-permissions/components/role-permission-matrix.tsx",
);

assert(
  customRolesQueriesSource.includes("moduleName: string;") &&
    customRolesQueriesSource.includes("modules ( display_name )"),
  "PermissionCatalogEntry carries moduleName, joined from permissions.modules",
);

// groupPermissionsByModule deliberately lives OUTSIDE custom-roles-queries.ts
// (which starts with `import "server-only"`) - it's imported as a VALUE by
// the client-side propose/edit forms, and a value import from a server-only
// module fails the build ("'server-only' cannot be imported from a Client
// Component module"). Only `import type` from that module is safe.
assert(
  !customRolesQueriesSource.includes(
    "export function groupPermissionsByModule",
  ),
  "groupPermissionsByModule must NOT live in the server-only custom-roles-queries.ts module",
);

assert(
  permissionGroupingSource.includes(
    "export function groupPermissionsByModule",
  ) &&
    !/^import "server-only";/m.test(permissionGroupingSource) &&
    permissionGroupingSource.includes(
      'import type { PermissionCatalogEntry } from "@/features/custom-roles/custom-roles-queries"',
    ),
  "groupPermissionsByModule lives in its own client-safe module, importing PermissionCatalogEntry as a type only",
);

assert(
  /a\.moduleName\.localeCompare\(b\.moduleName\)\s*\|\|\s*a\.code\.localeCompare\(b\.code\)/.test(
    customRolesQueriesSource,
  ),
  "listPermissionCatalog sorts by moduleName first, then code, so groupPermissionsByModule's consecutive-grouping approach is valid",
);

for (const formSource of [proposalFormSource, editFormSource]) {
  assert(
    formSource.includes("groupPermissionsByModule(permissionCatalog)") &&
      formSource.includes("group.moduleName"),
    "the permission checklist renders section headers per module group, not a flat list",
  );
}

assert(
  rolePermissionsQueriesSource.includes("moduleName: string;") &&
    rolePermissionsQueriesSource.includes("modules ( display_name )") &&
    /a\.moduleName\.localeCompare\(b\.moduleName\)\s*\|\|\s*\n?\s*a\.permissionCode\.localeCompare\(b\.permissionCode\)/.test(
      rolePermissionsQueriesSource,
    ),
  "RoleTemplatePermissionRow carries moduleName too, sorted moduleName-first same as the catalog",
);

assert(
  matrixSource.includes("function groupRowsByModule") &&
    matrixSource.includes("groupRowsByModule(activeGroup.rows)") &&
    matrixSource.includes("group.moduleName"),
  "the standard role-template matrix groups its rows by module too, not just the custom-role checklist",
);

console.log("Permission checklist module grouping verified.");
