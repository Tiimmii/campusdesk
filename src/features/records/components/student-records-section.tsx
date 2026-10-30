import { GENDER_OPTIONS } from "@/features/records/constants";
import type { StudentListParams } from "@/features/records/filters";
import {
  getStudentAccountRequirement,
  listActiveAcademicLevelOptions,
  listActiveDepartmentOptions,
  listStudents,
} from "@/features/records/queries";
import { createStudent } from "@/features/records/actions";
import { listStudentBulkImports } from "@/features/records/student-import-queries";
import { BulkImportPoller } from "@/features/records/components/bulk-import-poller";
import { StudentBulkImportForm } from "@/features/records/components/student-bulk-import-form";
import { StudentBulkImportJobCard } from "@/features/records/components/student-bulk-import-job-card";
import {
  StudentRecordForm,
  type StudentRecordFormField,
} from "@/features/records/components/student-record-form";
import { StudentRecordsTable } from "@/features/records/components/student-records-table";

// UI-only convenience, deliberately NOT in queries.ts (queries.ts has its
// own guardrail test asserting it never reimplements scope filtering -
// see student-records-configuration.test.mjs - since a divergent
// client-side re-implementation of has_student_scope's actual filtering
// logic would risk showing/hiding rows incorrectly). This only narrows
// which options appear in the class/department FILTER dropdowns; the
// actual student rows stay governed entirely by has_student_scope RLS
// regardless of what's offered here. A restricted scope array narrows the
// dropdown to what could actually match a visible student; a
// "true"/"*"/absent key is treated as unrestricted (shows every option),
// matching the common case rather than reimplementing has_student_scope's
// full truth table client-side.
function scopeAcademicStructureOptions<T extends { id: string }>(
  options: T[],
  scope: Record<string, unknown>,
  key: "academicLevelIds" | "departmentIds",
): T[] {
  const value = scope[key];
  if (!Array.isArray(value)) {
    return options;
  }
  const allowed = new Set(value.filter((id) => typeof id === "string"));
  return options.filter((option) => allowed.has(option.id));
}

// Shared with student-records-table.tsx's edit-sidebar form - a small,
// pure field-list builder, cheap enough to duplicate per file rather than
// add a shared module just for this.
function studentAccountFields(
  requirement: "required" | "optional" | "disabled",
): StudentRecordFormField[] {
  if (requirement === "disabled") {
    return [];
  }

  if (requirement === "required") {
    return [
      {
        kind: "hidden",
        name: "requestAccount",
        value: "true",
      },
      {
        kind: "email",
        label: "Student account email",
        name: "accountEmail",
        maxLength: 320,
      },
    ];
  }

  return [
    {
      kind: "checkbox",
      label: "Create a login account for this student",
      name: "requestAccount",
    },
    {
      kind: "email",
      label: "Student account email",
      name: "accountEmail",
      maxLength: 320,
      visibleWhen: { field: "requestAccount", checked: true },
    },
  ];
}

export async function StudentRecordsSection({
  tenantId,
  tenantSlug,
  params,
  editId,
  canManage,
  canManageAccounts,
  scope,
}: {
  tenantId: string;
  tenantSlug: string;
  params: StudentListParams;
  editId: string | null;
  canManage: boolean;
  canManageAccounts: boolean;
  scope: Record<string, unknown>;
}) {
  const [
    list,
    academicLevelOptions,
    departmentOptions,
    studentAccountRequirement,
    studentImports,
  ] = await Promise.all([
    listStudents(tenantId, params),
    listActiveAcademicLevelOptions(tenantId),
    listActiveDepartmentOptions(tenantId),
    // canManageAccounts (000075) also needs this - Create/Remove account
    // are gated on identity.account.manage, a permission independently
    // configurable from records.student.manage (both default to granted
    // together for ict_administrator/school_administrator, but neither is
    // locked, so a tenant can revoke one without the other). Fetching
    // only on canManage silently forced studentAccountRequirement to
    // "disabled" for an actor who has account-management rights but not
    // student-record-management rights, hiding both actions even when the
    // tenant's real policy allowed them.
    canManage || canManageAccounts
      ? getStudentAccountRequirement(tenantId)
      : ("disabled" as const),
    canManage ? listStudentBulkImports(tenantId) : [],
  ]);

  const academicLevelNames = academicLevelOptions.map((level) => level.name);
  const departmentNames = departmentOptions.map(
    (department) => department.name,
  );

  const academicLevelFieldOptions = [
    { value: "", label: "No level" },
    ...academicLevelOptions.map((level) => ({
      value: level.id,
      label: level.name,
    })),
  ];
  const departmentFieldOptions = [
    { value: "", label: "No department" },
    ...departmentOptions.map((department) => ({
      value: department.id,
      label: department.name,
    })),
  ];
  // User feedback: "The filters should also show filters within their
  // scope" - an HOD scoped to a specific department/level would otherwise
  // see every tenant-wide department/level in the filter dropdown, most of
  // which can never match a visible student for them (has_student_scope
  // already governs the actual rows - this only narrows what's offered as
  // a filter choice to match).
  const academicLevelFilterOptions = scopeAcademicStructureOptions(
    academicLevelOptions,
    scope,
    "academicLevelIds",
  ).map((level) => ({
    value: level.id,
    label: level.name,
  }));
  const departmentFilterOptions = scopeAcademicStructureOptions(
    departmentOptions,
    scope,
    "departmentIds",
  ).map((department) => ({
    value: department.id,
    label: department.name,
  }));

  return (
    <section aria-labelledby="students-heading" className="space-y-5">
      <h2 className="text-lg font-semibold" id="students-heading">
        Students
      </h2>
      <StudentRecordsTable
        academicLevelFieldOptions={academicLevelFieldOptions}
        academicLevelOptions={academicLevelFilterOptions}
        canManage={canManage}
        canManageAccounts={canManageAccounts}
        departmentFieldOptions={departmentFieldOptions}
        departmentOptions={departmentFilterOptions}
        initialEditId={canManage ? editId : null}
        list={list}
        params={params}
        studentAccountRequirement={studentAccountRequirement}
        tenantId={tenantId}
        tenantSlug={tenantSlug}
      />

      {canManage ? (
        <div className="grid gap-4 lg:grid-cols-2" id="create-student-form">
          <StudentRecordForm
            action={createStudent}
            fields={[
              { kind: "text", label: "First name", name: "firstName" },
              { kind: "text", label: "Last name", name: "lastName" },
              {
                kind: "text",
                label: "Admission number",
                name: "admissionNumber",
              },
              { kind: "date", label: "Date of birth", name: "dateOfBirth" },
              {
                kind: "select",
                label: "Gender",
                name: "gender",
                placeholder: "Choose a gender",
                options: GENDER_OPTIONS.map((value) => ({
                  value,
                  label: value,
                })),
              },
              {
                kind: "select",
                label: "Academic level",
                name: "academicLevelId",
                options: academicLevelFieldOptions,
              },
              {
                kind: "select",
                label: "Department",
                name: "departmentId",
                options: departmentFieldOptions,
              },
              ...studentAccountFields(studentAccountRequirement),
            ]}
            pendingLabel="Creating student"
            submitLabel="Add student"
            tenantId={tenantId}
            tenantSlug={tenantSlug}
            title="Add a student"
          />
          <div className="space-y-4">
            <StudentBulkImportForm
              academicLevelOptions={academicLevelNames}
              departmentOptions={departmentNames}
              studentAccountRequirement={studentAccountRequirement}
              tenantId={tenantId}
              tenantSlug={tenantSlug}
            />
            <BulkImportPoller
              active={studentImports.some(
                (job) => job.status === "queued" || job.status === "processing",
              )}
            />

            {studentImports.length > 0 ? (
              <div className="space-y-3 rounded-lg border p-4">
                <h3 className="text-sm font-semibold">
                  Recent student imports
                </h3>
                <ul className="space-y-3">
                  {studentImports.map((item) => (
                    <StudentBulkImportJobCard
                      academicLevelOptions={academicLevelNames}
                      departmentOptions={departmentNames}
                      job={item}
                      key={item.id}
                      studentAccountRequirement={studentAccountRequirement}
                      tenantId={tenantId}
                      tenantSlug={tenantSlug}
                    />
                  ))}
                </ul>
              </div>
            ) : null}
          </div>
        </div>
      ) : null}
    </section>
  );
}
