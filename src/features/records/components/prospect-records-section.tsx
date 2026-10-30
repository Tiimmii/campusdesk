import { createProspect } from "@/features/records/prospect-actions";
import type { ProspectListParams } from "@/features/records/prospect-filters";
import {
  listActiveGuardianOptions,
  listProspects,
} from "@/features/records/prospect-queries";
import { listProspectBulkImports } from "@/features/records/prospect-import-queries";
import { BulkImportPoller } from "@/features/records/components/bulk-import-poller";
import { ProspectBulkImportForm } from "@/features/records/components/prospect-bulk-import-form";
import { ProspectBulkImportJobCard } from "@/features/records/components/prospect-bulk-import-job-card";
import { ProspectRecordForm } from "@/features/records/components/prospect-record-form";
import { ProspectRecordsTable } from "@/features/records/components/prospect-records-table";

export async function ProspectRecordsSection({
  tenantId,
  tenantSlug,
  params,
  editId,
  canManageProspects,
  canManageGuardianLinks,
  admissionsModuleActive,
  canConvert,
  canManageStudents,
  conversionScope,
}: {
  tenantId: string;
  tenantSlug: string;
  params: ProspectListParams;
  editId: string | null;
  canManageProspects: boolean;
  canManageGuardianLinks: boolean;
  admissionsModuleActive: boolean;
  canConvert: boolean;
  canManageStudents: boolean;
  conversionScope: Record<string, unknown>;
}) {
  const [list, guardianOptionsRaw, bulkImports] = await Promise.all([
    listProspects(tenantId, params),
    canManageGuardianLinks ? listActiveGuardianOptions(tenantId) : [],
    canManageProspects ? listProspectBulkImports(tenantId) : [],
  ]);

  const guardianOptions = guardianOptionsRaw.map((guardian) => ({
    value: guardian.id,
    label: `${guardian.first_name} ${guardian.last_name}`,
  }));

  return (
    <section aria-labelledby="prospects-heading" className="space-y-5">
      <h2 className="text-lg font-semibold" id="prospects-heading">
        Prospects
      </h2>
      <p className="max-w-2xl text-sm leading-6 text-muted-foreground">
        Records shows manually created prospects and admissions applicants who
        have become eligible. New or incomplete public applications stay in the
        Admissions workspace until they qualify.
      </p>
      <ProspectRecordsTable
        admissionsModuleActive={admissionsModuleActive}
        canConvert={canConvert}
        canManageGuardianLinks={canManageGuardianLinks}
        canManageProspects={canManageProspects}
        canManageStudents={canManageStudents}
        conversionScope={conversionScope}
        guardianOptions={guardianOptions}
        initialEditId={canManageProspects ? editId : null}
        list={list}
        params={params}
        tenantId={tenantId}
        tenantSlug={tenantSlug}
      />

      {canManageProspects ? (
        <div className="grid gap-4 lg:grid-cols-2" id="create-prospect-form">
          <ProspectRecordForm
            action={createProspect}
            fields={[
              { kind: "text", label: "First name", name: "firstName" },
              { kind: "text", label: "Last name", name: "lastName" },
              { kind: "text", label: "Email", name: "email" },
              { kind: "text", label: "Phone", name: "phone" },
              { kind: "date", label: "Date of birth", name: "dateOfBirth" },
            ]}
            pendingLabel="Creating prospect"
            submitLabel="Add prospect"
            tenantId={tenantId}
            tenantSlug={tenantSlug}
            title="Add a prospect"
          />
          <div className="space-y-4">
            <ProspectBulkImportForm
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
                    <ProspectBulkImportJobCard
                      job={job}
                      key={job.id}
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
