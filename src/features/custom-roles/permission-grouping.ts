// Deliberately its own file, NOT part of custom-roles-queries.ts: that
// module starts with `import "server-only"`, and this pure grouping
// helper is imported as a VALUE (not just a type) by the client-side
// propose/edit permission checklists - importing any value export from a
// server-only module into a client component pulls the whole module into
// the browser bundle and fails the build ("'server-only' cannot be
// imported from a Client Component module"). `import type` alone is
// erased at compile time and would have been fine, but groupPermissionsByModule
// itself is a real function, not a type.
import type { PermissionCatalogEntry } from "@/features/custom-roles/custom-roles-queries";

export type PermissionModuleGroup = {
  moduleName: string;
  permissions: PermissionCatalogEntry[];
};

// Relies on `catalog` already being sorted by moduleName
// (listPermissionCatalog's own sort order), so this only needs to detect
// a change from the PREVIOUS entry rather than build a lookup map.
export function groupPermissionsByModule(
  catalog: PermissionCatalogEntry[],
): PermissionModuleGroup[] {
  const groups: PermissionModuleGroup[] = [];
  for (const permission of catalog) {
    const currentGroup = groups.at(-1);
    if (currentGroup && currentGroup.moduleName === permission.moduleName) {
      currentGroup.permissions.push(permission);
    } else {
      groups.push({
        moduleName: permission.moduleName,
        permissions: [permission],
      });
    }
  }
  return groups;
}
