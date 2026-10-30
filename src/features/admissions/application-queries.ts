import "server-only";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { fetchApplicationList } from "@/features/admissions/application-list-query";
import type { ApplicationListParams } from "@/features/admissions/application-filters";
export async function listApplications(
  tenantId: string,
  admissionPeriodId: string,
  params: ApplicationListParams,
) {
  return fetchApplicationList(
    await createServerSupabaseClient(),
    tenantId,
    admissionPeriodId,
    params,
  );
}
