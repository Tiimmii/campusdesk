"use server";

import { createServerSupabaseClient } from "@/lib/supabase/server";
import {
  attachDebugDetail,
  fail,
  ok,
  type ActionResult,
} from "@/lib/errors/action-result";
import {
  authorizeMutation,
  mapAdmissionsExamRpcError,
} from "@/features/admissions/exam-action-helpers";
import {
  assignAdmissionsExamPackageSchema,
  listAdmissionsExamCandidateProspectsSchema,
} from "@/features/admissions/exam-assignment-schemas";

export type AdmissionsExamCandidateProspect = {
  prospectId: string;
  firstName: string;
  lastName: string;
  status: string;
  missingRequiredCount: number;
};

// Plain Server Actions (not useActionState form actions), mirroring
// listAssessmentAccessCodeCandidates/generateAssessmentAccessCodes'
// established shape exactly - called directly from the assign dialog via a
// promise, not through a <form action>.

// Deliberately NOT scoped/filtered/searched server-side - matches
// list_admissions_exam_candidate_prospects itself (000093's own header:
// "it dosent have to be enforced... it could be a filter"). Returns every
// non-deleted prospect; search, status, and completeness filtering are the
// assign dialog's own client-side job, off by default.
export async function listAdmissionsExamCandidateProspects(
  tenantId: string,
  tenantSlug: string,
): Promise<ActionResult<{ prospects: AdmissionsExamCandidateProspect[] }>> {
  const parsed = listAdmissionsExamCandidateProspectsSchema.safeParse({
    tenantId,
    tenantSlug,
  });
  if (!parsed.success)
    return fail("VALIDATION_FAILED", "Check the highlighted fields.", {
      fieldErrors: parsed.error?.flatten().fieldErrors,
    });

  const permission = await authorizeMutation(parsed.data.tenantId);
  if (!permission.ok) return permission;

  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc(
    "list_admissions_exam_candidate_prospects",
    {
      p_tenant_id: parsed.data.tenantId,
      p_tenant_slug: parsed.data.tenantSlug,
    },
  );
  if (error)
    return attachDebugDetail(
      mapAdmissionsExamRpcError(error.message, "candidate list"),
      error.message,
    );

  const rows = (data ?? []) as {
    prospect_id: string;
    first_name: string;
    last_name: string;
    status: string;
    missing_required_count: number;
  }[];

  return ok({
    prospects: rows.map((row) => ({
      prospectId: row.prospect_id,
      firstName: row.first_name,
      lastName: row.last_name,
      status: row.status,
      missingRequiredCount: row.missing_required_count,
    })),
  });
}

export type AssignedAdmissionsExamAccessCode = {
  prospectId: string;
  admissionsExamId: string;
  code: string;
  pin: string;
};

// Batch, explicit officer-driven assignment (mirrors
// generateAssessmentAccessCodes/000076's own precedent: no auto-select).
// One access code per exam in the package, per selected prospect - a
// 3-exam package returns 3 rows per prospect. Re-assigning a prospect
// already assigned unconditionally regenerates their codes, matching
// assign_admissions_exam_package's own on-conflict-do-update behavior.
export async function assignAdmissionsExamPackage(
  tenantId: string,
  tenantSlug: string,
  packageId: string,
  prospectIds: string[],
): Promise<ActionResult<{ codes: AssignedAdmissionsExamAccessCode[] }>> {
  const parsed = assignAdmissionsExamPackageSchema.safeParse({
    tenantId,
    tenantSlug,
    packageId,
    prospectIds,
  });
  if (!parsed.success)
    return fail("VALIDATION_FAILED", "Check the highlighted fields.", {
      fieldErrors: parsed.error?.flatten().fieldErrors,
    });

  const permission = await authorizeMutation(parsed.data.tenantId);
  if (!permission.ok) return permission;

  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc("assign_admissions_exam_package", {
    p_tenant_id: parsed.data.tenantId,
    p_tenant_slug: parsed.data.tenantSlug,
    p_package_id: parsed.data.packageId,
    p_prospect_ids: parsed.data.prospectIds,
  });
  if (error)
    return attachDebugDetail(
      mapAdmissionsExamRpcError(error.message, "exam package assignment"),
      error.message,
    );

  const rows = (data ?? []) as {
    prospect_id: string;
    admissions_exam_id: string;
    code: string;
    pin: string;
  }[];

  return ok({
    codes: rows.map((row) => ({
      prospectId: row.prospect_id,
      admissionsExamId: row.admissions_exam_id,
      code: row.code,
      pin: row.pin,
    })),
  });
}
