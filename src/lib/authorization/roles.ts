import "server-only";

export const STANDARD_ROLE_TEMPLATE_SLUGS = [
  "platform_super_admin",
  "school_administrator",
  "ict_administrator",
  "hod",
  "teacher",
  "accountant",
  "admissions_officer",
  "guidance_counselor",
  "parent_guardian",
  "student",
] as const;

export type StandardRoleTemplateSlug =
  (typeof STANDARD_ROLE_TEMPLATE_SLUGS)[number];

export function isPlatformSuperAdminRole(
  roleTemplateSlug: string | null | undefined,
) {
  return roleTemplateSlug === "platform_super_admin";
}

export function isPlatformMembership(membership: {
  roleTemplateSlug: string | null | undefined;
  tenantType: string | null | undefined;
  tenantStatus: string | null | undefined;
  tenantDeletedAt: string | null | undefined;
}) {
  return (
    isPlatformSuperAdminRole(membership.roleTemplateSlug) &&
    membership.tenantType === "platform" &&
    membership.tenantStatus === "active" &&
    !membership.tenantDeletedAt
  );
}
