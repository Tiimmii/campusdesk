import { Suspense, type ReactNode } from "react";
import Link from "next/link";
import { connection } from "next/server";

import { PageContentSkeleton } from "@/components/app/loading-states";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { resolveTenantContextBySlug } from "@/lib/tenant/context";
import { RoleTemplatePermissionMatrix } from "@/features/role-permissions/components/role-permission-matrix";
import { getRoleTemplatePermissionMatrix } from "@/features/role-permissions/queries";
import { CustomRoleProposalForm } from "@/features/custom-roles/components/custom-role-proposal-form";
import { CustomRolePendingList } from "@/features/custom-roles/components/custom-role-pending-list";
import { CustomRoleOwnList } from "@/features/custom-roles/components/custom-role-own-list";
import {
  countActiveSchoolAdministrators,
  listCloneableRoleTemplates,
  listOwnCustomRoles,
  listPendingRoleApprovalRequests,
  listPermissionCatalog,
} from "@/features/custom-roles/custom-roles-queries";

function PermissionsFallback() {
  // The top progress bar (NextTopLoader, root layout) is the primary
  // loading signal now - this neutral skeleton only exists to avoid a
  // blank content flash between the shell rendering and real content
  // arriving, not to explain what's happening (no "Verifying access"
  // text - see the s7-support hardening doc's access-check theme).
  return <PageContentSkeleton />;
}

function TenantAccessUnavailable() {
  return (
    <section className="mx-auto flex min-h-[60vh] w-full max-w-xl flex-col justify-center gap-4 px-6 py-16">
      <p className="text-sm font-medium uppercase tracking-[0.2em] text-muted-foreground">
        Access unavailable
      </p>
      <h1 className="text-3xl font-semibold tracking-normal">
        Workspace access is not ready.
      </h1>
      <p className="text-sm leading-6 text-muted-foreground">
        Your account is authenticated, but this workspace is not available for
        your profile.
      </p>
    </section>
  );
}

function TenantSuspendedState() {
  return (
    <section className="mx-auto flex min-h-[60vh] w-full max-w-xl flex-col justify-center gap-4 px-6 py-16">
      <p className="text-sm font-medium uppercase tracking-[0.2em] text-muted-foreground">
        Workspace suspended
      </p>
      <h1 className="text-3xl font-semibold tracking-normal">
        This school workspace is suspended.
      </h1>
      <p className="text-sm leading-6 text-muted-foreground">
        Protected school operations are unavailable until Platform reactivates this
        workspace.
      </p>
    </section>
  );
}

async function PermissionsPageContent({
  params,
}: {
  params: Promise<{ tenantSlug: string }>;
}) {
  await connection();
  const { tenantSlug } = await params;

  const context = await resolveTenantContextBySlug(tenantSlug, {
    allowSetupTenant: true,
    allowSuspendedTenant: true,
  });

  if (!context.ok) {
    return <TenantAccessUnavailable />;
  }

  if (context.data.tenant.status === "suspended") {
    return <TenantSuspendedState />;
  }

  const canRead = context.data.membership.permissionCodes.some((code) =>
    [
      "role_template_permission.read",
      "role_template_permission.manage",
    ].includes(code),
  );

  // Story 12.1: a separate feature from the standard-role matrix (that one
  // *restricts* a shared standard template; this one *creates* a brand-new,
  // tenant-owned role) - its own module + permission gate, not reused from
  // role_template_permission.read/.manage.
  const canProposeCustomRole =
    context.data.activeModuleSlugs.includes("custom_role_templates") &&
    context.data.membership.permissionCodes.includes("custom_role.manage");

  // Bug fix (live user report, 2026-09-05): canRead and canProposeCustomRole
  // gate two genuinely independent features - a role holding ONLY
  // custom_role.manage (no role_template_permission.read/.manage) was
  // previously turned away here before canProposeCustomRole was ever even
  // reached. Only block the whole page when NEITHER gate passes.
  if (!canRead && !canProposeCustomRole) {
    return <TenantAccessUnavailable />;
  }

  const canManage = context.data.membership.permissionCodes.includes(
    "role_template_permission.manage",
  );
  const tenantId = context.data.tenant.id;
  const groups = canRead
    ? await getRoleTemplatePermissionMatrix(tenantId)
    : null;

  let customRoleSection: ReactNode = null;
  if (canProposeCustomRole) {
    const [
      cloneableRoles,
      ownRoles,
      permissionCatalog,
      pendingRequests,
      adminCount,
    ] = await Promise.all([
      listCloneableRoleTemplates(tenantId),
      listOwnCustomRoles(tenantId),
      listPermissionCatalog(),
      listPendingRoleApprovalRequests(tenantId, tenantSlug),
      countActiveSchoolAdministrators(tenantId, tenantSlug),
    ]);

    customRoleSection = (
      <div className="space-y-6">
        <p className="max-w-2xl text-sm leading-6 text-muted-foreground">
          Propose a role tailored to how this school actually operates. Every
          proposal needs a second School Administrator&apos;s sign-off before it
          goes live.
        </p>

        <Tabs defaultValue="propose">
          <TabsList className="mb-2">
            <TabsTrigger value="propose">Propose a new role</TabsTrigger>
            <TabsTrigger value="pending">
              Pending proposals
              {pendingRequests.length > 0 ? ` (${pendingRequests.length})` : ""}
            </TabsTrigger>
            <TabsTrigger value="own">Custom roles</TabsTrigger>
          </TabsList>

          <TabsContent value="propose">
            <CustomRoleProposalForm
              adminCount={adminCount}
              cloneableRoles={cloneableRoles}
              permissionCatalog={permissionCatalog}
              tenantId={tenantId}
              tenantSlug={tenantSlug}
            />
          </TabsContent>

          <TabsContent value="pending">
            <CustomRolePendingList
              ownRoles={ownRoles}
              profileId={context.data.actor.profileId}
              requests={pendingRequests}
              tenantId={tenantId}
              tenantSlug={tenantSlug}
            />
          </TabsContent>

          <TabsContent value="own">
            <CustomRoleOwnList
              adminCount={adminCount}
              permissionCatalog={permissionCatalog}
              pendingEntityIds={
                new Set(
                  pendingRequests
                    .map((request) => request.entityId)
                    .filter((id): id is string => id !== null),
                )
              }
              roles={ownRoles}
              tenantId={tenantId}
              tenantSlug={tenantSlug}
            />
          </TabsContent>
        </Tabs>
      </div>
    );
  }

  const standardRolesSection = groups ? (
    <div className="space-y-6">
      <p className="max-w-2xl text-sm leading-6 text-muted-foreground">
        Review standard role templates and restrict the permissions that
        aren&apos;t locked. Changes apply immediately to every staff member
        assigned that role at this school.
      </p>

      <RoleTemplatePermissionMatrix
        canManage={canManage}
        groups={groups}
        tenantId={tenantId}
        tenantSlug={tenantSlug}
      />
    </div>
  ) : null;

  return (
    <section className="mx-auto w-full max-w-5xl space-y-8 px-6 py-10 lg:px-8">
      <div className="flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
        <div className="space-y-2">
          <p className="text-sm font-semibold uppercase tracking-normal text-primary">
            School configuration
          </p>
          <h1 className="text-3xl font-semibold tracking-normal">
            Permissions
          </h1>
          <p className="max-w-2xl text-sm leading-6 text-muted-foreground">
            Manage this school&apos;s roles and permissions.
          </p>
        </div>
        <Button asChild variant="outline">
          <Link href={`/${tenantSlug}`}>Back to settings</Link>
        </Button>
      </div>

      {standardRolesSection && customRoleSection ? (
        <Tabs defaultValue="standard">
          <TabsList className="mb-2">
            <TabsTrigger value="standard">Standard roles</TabsTrigger>
            <TabsTrigger value="custom">Custom roles</TabsTrigger>
          </TabsList>

          <TabsContent value="standard">{standardRolesSection}</TabsContent>
          <TabsContent value="custom">{customRoleSection}</TabsContent>
        </Tabs>
      ) : (
        (standardRolesSection ?? customRoleSection)
      )}
    </section>
  );
}

export default function PermissionsPage({
  params,
}: {
  params: Promise<{ tenantSlug: string }>;
}) {
  return (
    <Suspense fallback={<PermissionsFallback />}>
      <PermissionsPageContent params={params} />
    </Suspense>
  );
}
