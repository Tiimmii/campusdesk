import type { ApplicationListParams } from "@/features/admissions/application-filters";
import { listApplications } from "@/features/admissions/application-queries";
import { AdmissionsApplicationsTable } from "@/features/admissions/components/admissions-applications-table";
import type { ConversionPlacementScope } from "@/features/admissions/application-detail-query";
import type { AdmissionPeriodRow } from "@/features/admissions/period-queries";
export async function AdmissionsApplicationsSection({
  tenantId,
  tenantSlug,
  params,
  canManage,
  canConvert,
  canManageStudents,
  conversionScope,
  canReadGuardians,
  periods,
  selectedPeriod,
}: {
  tenantId: string;
  tenantSlug: string;
  params: ApplicationListParams;
  canManage: boolean;
  canConvert: boolean;
  canManageStudents: boolean;
  conversionScope: ConversionPlacementScope;
  canReadGuardians: boolean;
  periods: AdmissionPeriodRow[];
  selectedPeriod: AdmissionPeriodRow;
}) {
  const list = await listApplications(tenantId, selectedPeriod.id, params);
  return (
    <AdmissionsApplicationsTable
      tenantId={tenantId}
      tenantSlug={tenantSlug}
      params={params}
      list={list}
      canManage={canManage}
      canConvert={canConvert}
      canManageStudents={canManageStudents}
      conversionScope={conversionScope}
      canReadGuardians={canReadGuardians}
      periods={periods}
      selectedPeriod={selectedPeriod}
    />
  );
}
