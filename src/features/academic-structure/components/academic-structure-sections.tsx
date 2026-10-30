import {
  createAcademicLevel,
  createAcademicSession,
  createAcademicTerm,
  createDepartment,
  createSubject,
} from "@/features/academic-structure/actions";
import { type AcademicStructureListParams } from "@/features/academic-structure/filters";
import {
  listAcademicLevels,
  listAcademicSessions,
  listAcademicTerms,
  listActiveAcademicSessionOptions,
  listActiveDepartmentOptions,
  listDepartments,
  listLevelCategories,
  listSubjects,
} from "@/features/academic-structure/queries";
import { AcademicLevelsTable } from "@/features/academic-structure/components/academic-levels-table";
import { AcademicSessionsTable } from "@/features/academic-structure/components/academic-sessions-table";
import { AcademicStructureRecordForm } from "@/features/academic-structure/components/academic-structure-record-form";
import { AcademicTermsTable } from "@/features/academic-structure/components/academic-terms-table";
import { DepartmentsTable } from "@/features/academic-structure/components/departments-table";
import { LevelCategoryManager } from "@/features/academic-structure/components/level-category-manager";
import { SubjectsTable } from "@/features/academic-structure/components/subjects-table";

export async function AcademicSessionsSection({
  tenantId,
  tenantSlug,
  params,
  editId,
}: {
  tenantId: string;
  tenantSlug: string;
  params: AcademicStructureListParams;
  editId: string | null;
}) {
  const list = await listAcademicSessions(tenantId, params);

  return (
    <section aria-labelledby="academic-sessions-heading" className="space-y-5">
      <h2 className="text-lg font-semibold" id="academic-sessions-heading">
        Sessions
      </h2>
      <AcademicSessionsTable
        initialEditId={editId}
        list={list}
        params={params}
        tenantId={tenantId}
        tenantSlug={tenantSlug}
      />

      <AcademicStructureRecordForm
        action={createAcademicSession}
        fields={[
          { kind: "text", label: "Name", name: "name" },
          { kind: "date", label: "Start date", name: "startDate" },
          { kind: "date", label: "End date", name: "endDate" },
        ]}
        pendingLabel="Creating session"
        submitLabel="Add session"
        tenantId={tenantId}
        tenantSlug={tenantSlug}
        title="Add a session"
      />
    </section>
  );
}

export async function AcademicTermsSection({
  tenantId,
  tenantSlug,
  params,
  editId,
}: {
  tenantId: string;
  tenantSlug: string;
  params: AcademicStructureListParams;
  editId: string | null;
}) {
  const [list, sessionOptions] = await Promise.all([
    listAcademicTerms(tenantId, params),
    listActiveAcademicSessionOptions(tenantId),
  ]);
  const sessionFieldOptions = sessionOptions.map((session) => ({
    value: session.id,
    label: session.name,
  }));

  return (
    <section aria-labelledby="academic-terms-heading" className="space-y-5">
      <h2 className="text-lg font-semibold" id="academic-terms-heading">
        Terms
      </h2>
      <AcademicTermsTable
        emptyDescription={
          sessionFieldOptions.length === 0
            ? "Add a session first, then create its terms."
            : "Adjust the search or filter, or create the first term."
        }
        initialEditId={editId}
        list={list}
        params={params}
        sessionOptions={sessionFieldOptions}
        tenantId={tenantId}
        tenantSlug={tenantSlug}
      />

      {sessionFieldOptions.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          Add a session before creating terms.
        </p>
      ) : (
        <AcademicStructureRecordForm
          action={createAcademicTerm}
          fields={[
            {
              kind: "select",
              label: "Session",
              name: "sessionId",
              options: sessionFieldOptions,
              placeholder: "Choose a session",
            },
            { kind: "text", label: "Name", name: "name" },
            {
              kind: "number",
              label: "Sequence",
              name: "sequence",
              min: 1,
              max: 20,
            },
            { kind: "date", label: "Start date", name: "startDate" },
            { kind: "date", label: "End date", name: "endDate" },
          ]}
          pendingLabel="Creating term"
          submitLabel="Add term"
          tenantId={tenantId}
          tenantSlug={tenantSlug}
          title="Add a term"
        />
      )}
    </section>
  );
}

export async function AcademicLevelsSection({
  tenantId,
  tenantSlug,
  params,
  editId,
}: {
  tenantId: string;
  tenantSlug: string;
  params: AcademicStructureListParams;
  editId: string | null;
}) {
  const [list, categories] = await Promise.all([
    listAcademicLevels(tenantId, params),
    listLevelCategories(tenantId),
  ]);
  const activeCategoryOptions = categories
    .filter((category) => category.status !== "archived")
    .map((category) => ({ value: category.id, label: category.name }));
  const categoryFieldOptions = [
    { value: "", label: "No category" },
    ...activeCategoryOptions,
  ];

  return (
    <section aria-labelledby="academic-levels-heading" className="space-y-5">
      <h2 className="text-lg font-semibold" id="academic-levels-heading">
        Levels
      </h2>
      <LevelCategoryManager
        categories={categories}
        tenantId={tenantId}
        tenantSlug={tenantSlug}
      />
      <AcademicLevelsTable
        categoryFieldOptions={categoryFieldOptions}
        categoryOptions={activeCategoryOptions}
        initialEditId={editId}
        list={list}
        params={params}
        tenantId={tenantId}
        tenantSlug={tenantSlug}
      />

      <AcademicStructureRecordForm
        action={createAcademicLevel}
        fields={[
          { kind: "text", label: "Name", name: "name" },
          {
            kind: "select",
            label: "Category",
            name: "categoryId",
            options: categoryFieldOptions,
          },
          {
            kind: "number",
            label: "Sequence",
            name: "sequence",
            min: 0,
            max: 200,
          },
        ]}
        pendingLabel="Creating level"
        submitLabel="Add level"
        tenantId={tenantId}
        tenantSlug={tenantSlug}
        title="Add a level"
      />
    </section>
  );
}

export async function DepartmentsSection({
  tenantId,
  tenantSlug,
  params,
  editId,
}: {
  tenantId: string;
  tenantSlug: string;
  params: AcademicStructureListParams;
  editId: string | null;
}) {
  const list = await listDepartments(tenantId, params);

  return (
    <section aria-labelledby="departments-heading" className="space-y-5">
      <h2 className="text-lg font-semibold" id="departments-heading">
        Departments
      </h2>
      <DepartmentsTable
        initialEditId={editId}
        list={list}
        params={params}
        tenantId={tenantId}
        tenantSlug={tenantSlug}
      />

      <AcademicStructureRecordForm
        action={createDepartment}
        fields={[{ kind: "text", label: "Name", name: "name" }]}
        pendingLabel="Creating department"
        submitLabel="Add department"
        tenantId={tenantId}
        tenantSlug={tenantSlug}
        title="Add a department"
      />
    </section>
  );
}

export async function SubjectsSection({
  tenantId,
  tenantSlug,
  params,
  editId,
}: {
  tenantId: string;
  tenantSlug: string;
  params: AcademicStructureListParams;
  editId: string | null;
}) {
  const [list, departmentOptions] = await Promise.all([
    listSubjects(tenantId, params),
    listActiveDepartmentOptions(tenantId),
  ]);
  const departmentFieldOptions = [
    { value: "", label: "No department" },
    ...departmentOptions.map((department) => ({
      value: department.id,
      label: department.name,
    })),
  ];

  return (
    <section aria-labelledby="subjects-heading" className="space-y-5">
      <div>
        <h2 className="text-lg font-semibold" id="subjects-heading">
          Subjects
        </h2>
        <p className="text-sm text-muted-foreground">
          Also referred to as &ldquo;Courses&rdquo; for tertiary institutions.
        </p>
      </div>
      <SubjectsTable
        departmentOptions={departmentFieldOptions}
        emptyDescription="Adjust the search or filter, or create the first subject."
        initialEditId={editId}
        list={list}
        params={params}
        tenantId={tenantId}
        tenantSlug={tenantSlug}
      />

      <AcademicStructureRecordForm
        action={createSubject}
        fields={[
          { kind: "text", label: "Name", name: "name" },
          {
            kind: "select",
            label: "Department",
            name: "departmentId",
            options: departmentFieldOptions,
          },
        ]}
        pendingLabel="Creating subject"
        submitLabel="Add subject"
        tenantId={tenantId}
        tenantSlug={tenantSlug}
        title="Add a subject"
      />
    </section>
  );
}
