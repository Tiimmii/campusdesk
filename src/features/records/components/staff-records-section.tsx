import {
  listActiveAcademicLevelOptions,
  listActiveDepartmentOptions,
} from "@/features/records/queries";
import type { StaffListParams } from "@/features/records/staff-filters";
import {
  listAssignableRoleTemplates,
  listStaff,
} from "@/features/records/staff-queries";
import { createStaff } from "@/features/records/staff-actions";
import { inviteStaffMember } from "@/features/records/staff-invitation-actions";
import { listStaffBulkImports } from "@/features/records/staff-import-queries";
import { BulkImportPoller } from "@/features/records/components/bulk-import-poller";
import { StaffBulkImportForm } from "@/features/records/components/staff-bulk-import-form";
import { StaffBulkImportJobCard } from "@/features/records/components/staff-bulk-import-job-card";
import { StaffRecordForm } from "@/features/records/components/staff-record-form";
import { StaffRecordsTable } from "@/features/records/components/staff-records-table";

export async function StaffRecordsSection({
  tenantId,
  tenantSlug,
  params,
  editId,
  canManageStaff,
  canManageMembership,
  canManageAccounts,
  currentMembershipId,
}: {
  tenantId: string;
  tenantSlug: string;
  params: StaffListParams;
  editId: string | null;
  canManageStaff: boolean;
  canManageMembership: boolean;
  canManageAccounts: boolean;
  currentMembershipId: string;
}) {
  const [
    list,
    academicLevelOptionsRaw,
    departmentOptionsRaw,
    roleTemplatesRaw,
    bulkImports,
  ] = await Promise.all([
    listStaff(tenantId, params),
    canManageMembership ? listActiveAcademicLevelOptions(tenantId) : [],
    listActiveDepartmentOptions(tenantId),
    canManageMembership ? listAssignableRoleTemplates() : [],
    canManageMembership ? listStaffBulkImports(tenantId) : [],
  ]);

  const canManage = canManageStaff || canManageMembership;

  const academicLevelOptions = academicLevelOptionsRaw.map((level) => ({
    value: level.id,
    label: level.name,
  }));
  const departmentOptions = departmentOptionsRaw.map((department) => ({
    value: department.id,
    label: department.name,
  }));
  const roleTemplateOptions = roleTemplatesRaw.map((role) => ({
    value: role.id,
    label: role.display_name,
  }));
  const roleNames = roleTemplatesRaw.map((role) => role.display_name);
  const unattachedMembershipOptions = list.rows
    .filter((row) => row.staffId === null)
    .map((row) => ({
      value: row.membershipId,
      label: `${row.displayName} (${row.roleTemplateLabel})`,
    }));

  return (
    <section aria-labelledby="staff-heading" className="space-y-5">
      <h2 className="text-lg font-semibold" id="staff-heading">
        Staff
      </h2>
      <StaffRecordsTable
        academicLevelOptions={academicLevelOptions}
        canManage={canManage}
        canManageAccounts={canManageAccounts}
        canManageMembership={canManageMembership}
        canManageStaff={canManageStaff}
        currentMembershipId={currentMembershipId}
        departmentOptions={departmentOptions}
        hasUnattachedMemberships={unattachedMembershipOptions.length > 0}
        initialEditId={canManage ? editId : null}
        list={list}
        params={params}
        roleTemplateOptions={roleTemplateOptions}
        tenantId={tenantId}
        tenantSlug={tenantSlug}
      />

      <div className="space-y-6">
        {canManageMembership ? (
          <div id="invite-staff-form">
            <StaffRecordForm
              action={inviteStaffMember}
              description="Sends an account-setup invitation by email. Once the invited person activates their account, add their employment record below."
              fields={[
                {
                  kind: "text",
                  label: "Email",
                  name: "email",
                  required: true,
                },
                {
                  kind: "text",
                  label: "Display name",
                  name: "displayName",
                  required: true,
                },
                {
                  kind: "select",
                  label: "Role",
                  name: "roleTemplateId",
                  placeholder: "Choose a role",
                  options: roleTemplateOptions,
                  required: true,
                },
              ]}
              pendingLabel="Sending invitation"
              submitLabel="Send invitation"
              tenantId={tenantId}
              tenantSlug={tenantSlug}
              title="Invite a staff member"
            />
          </div>
        ) : null}

        {canManageMembership ? (
          <div className="space-y-4">
            <StaffBulkImportForm
              roleOptions={roleNames}
              tenantId={tenantId}
              tenantSlug={tenantSlug}
            />

            <BulkImportPoller
              active={bulkImports.some(
                (job) => job.status === "queued" || job.status === "processing",
              )}
            />

            {bulkImports.length > 0 ? (
              <div className="space-y-2 rounded-lg border p-4">
                <h3 className="text-sm font-semibold">Recent imports</h3>
                <ul className="space-y-3">
                  {bulkImports.map((job) => (
                    <StaffBulkImportJobCard
                      job={job}
                      key={job.id}
                      roleOptions={roleNames}
                      tenantId={tenantId}
                      tenantSlug={tenantSlug}
                    />
                  ))}
                </ul>
              </div>
            ) : null}
          </div>
        ) : null}

        {canManageStaff && unattachedMembershipOptions.length > 0 ? (
          <div id="create-staff-form">
            <StaffRecordForm
              action={createStaff}
              fields={[
                {
                  kind: "select",
                  label: "Membership",
                  name: "membershipId",
                  placeholder: "Choose a staff member",
                  options: unattachedMembershipOptions,
                  required: true,
                },
                { kind: "text", label: "Job title", name: "jobTitle" },
                {
                  kind: "select",
                  label: "Department",
                  name: "departmentId",
                  options: [
                    { value: "", label: "No department" },
                    ...departmentOptions,
                  ],
                },
                { kind: "date", label: "Hire date", name: "hireDate" },
              ]}
              pendingLabel="Creating employment record"
              submitLabel="Add employment record"
              tenantId={tenantId}
              tenantSlug={tenantSlug}
              title="Add an employment record"
            />
          </div>
        ) : null}
      </div>
    </section>
  );
}
