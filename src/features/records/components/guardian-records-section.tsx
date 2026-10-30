import { createGuardian } from "@/features/records/guardian-actions";
import type { GuardianListParams } from "@/features/records/guardian-filters";
import {
  getGuardianAccountRequirement,
  listActiveStudentOptions,
  listGuardians,
} from "@/features/records/guardian-queries";
import {
  GuardianRecordForm,
  type GuardianRecordFormField,
} from "@/features/records/components/guardian-record-form";
import { PossibleGuardianMatchesPanel } from "@/features/records/components/possible-guardian-matches-panel";
import { GuardianRecordsTable } from "@/features/records/components/guardian-records-table";

// Duplicated (not shared) in guardian-records-table.tsx's edit-sidebar
// form - matches studentAccountFields' identical duplication precedent
// between student-records-section.tsx and student-records-table.tsx, and
// avoids a circular import between this file (which renders
// GuardianRecordsTable) and that one. Guardians reuse the record's own
// `email` field for the account login (unlike students, which have no
// contact-email concept and need a separate accountEmail field), so this
// only ever adds the "Create a login account" checkbox, never a second
// email input.
function guardianAccountFields(
  requirement: "required" | "optional" | "disabled",
): GuardianRecordFormField[] {
  if (requirement === "disabled") {
    return [];
  }

  if (requirement === "required") {
    return [
      {
        kind: "checkbox",
        label: "Create a login account for this guardian",
        name: "requestAccount",
        defaultChecked: true,
        helpText: "Requires an email address on this record.",
      },
    ];
  }

  return [
    {
      kind: "checkbox",
      label: "Create a login account for this guardian",
      name: "requestAccount",
      helpText: "Requires an email address on this record.",
    },
  ];
}

export async function GuardianRecordsSection({
  tenantId,
  tenantSlug,
  params,
  editId,
  canManage,
  canManageAccounts,
}: {
  tenantId: string;
  tenantSlug: string;
  params: GuardianListParams;
  editId: string | null;
  canManage: boolean;
  canManageAccounts: boolean;
}) {
  const [list, studentOptionsRaw, guardianAccountRequirement] =
    await Promise.all([
      listGuardians(tenantId, params),
      canManage ? listActiveStudentOptions(tenantId) : [],
      // canManageAccounts also needs this - see studentAccountFields'
      // identical precedent in student-records-section.tsx for why this
      // isn't gated on canManage alone.
      canManage || canManageAccounts
        ? getGuardianAccountRequirement(tenantId)
        : ("disabled" as const),
    ]);

  const studentOptions = studentOptionsRaw.map((student) => ({
    value: student.id,
    label: `${student.first_name} ${student.last_name}`,
  }));

  return (
    <section aria-labelledby="guardians-heading" className="space-y-5">
      <h2 className="text-lg font-semibold" id="guardians-heading">
        Parents &amp; guardians
      </h2>
      <GuardianRecordsTable
        canManage={canManage}
        canManageAccounts={canManageAccounts}
        guardianAccountRequirement={guardianAccountRequirement}
        initialEditId={canManage ? editId : null}
        list={list}
        params={params}
        studentOptions={studentOptions}
        tenantId={tenantId}
        tenantSlug={tenantSlug}
      />

      {canManage ? (
        <div className="space-y-4" id="create-guardian-form">
          <PossibleGuardianMatchesPanel
            tenantId={tenantId}
            tenantSlug={tenantSlug}
          />
          <GuardianRecordForm
            action={createGuardian}
            fields={[
              {
                kind: "text",
                label: "First name",
                name: "firstName",
                required: true,
              },
              {
                kind: "text",
                label: "Last name",
                name: "lastName",
                required: true,
              },
              { kind: "text", label: "Email", name: "email" },
              { kind: "text", label: "Phone", name: "phone" },
              ...guardianAccountFields(guardianAccountRequirement),
            ]}
            pendingLabel="Creating guardian"
            submitLabel="Add guardian"
            tenantId={tenantId}
            tenantSlug={tenantSlug}
            title="Add a parent or guardian"
          />
        </div>
      ) : null}
    </section>
  );
}
