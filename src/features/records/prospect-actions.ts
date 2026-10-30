"use server";

import { revalidatePath } from "next/cache";

import { requirePermission } from "@/lib/authorization/permissions";
import {
  attachDebugDetail,
  fail,
  ok,
  type ActionResult,
} from "@/lib/errors/action-result";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import type { ProspectRecordActionState } from "@/features/records/prospect-action-states";
import {
  archiveProspectSchema,
  bulkArchiveProspectSchema,
  createProspectSchema,
  deleteProspectSchema,
  linkProspectGuardianSchema,
  unlinkProspectGuardianSchema,
  updateProspectPhotoSchema,
  updateProspectSchema,
} from "@/features/records/prospect-schemas";

const PROSPECT_PERMISSION_CODE = "records.prospect.manage";
const GUARDIAN_PERMISSION_CODE = "records.guardian.manage";
const MODULE_SLUG = "records";

type ProspectRpcRow = { id: string };

function prospectsPath(tenantSlug: string) {
  return `/${tenantSlug}/records/prospects`;
}

export async function authorizeProspectMutation(tenantId: string) {
  const permission = await requirePermission({
    tenantId,
    permissionCode: PROSPECT_PERMISSION_CODE,
    moduleSlug: MODULE_SLUG,
    allowSetupTenant: true,
  });

  if (!permission.ok) {
    return permission;
  }

  if (permission.data.actor.isPlatformActor) {
    return fail(
      "FORBIDDEN",
      "School tenant prospect records require a matching school tenant membership.",
    );
  }

  return permission;
}

// Link/unlink is gated by records.guardian.manage, not a prospect permission
// - mirrors linkStudentGuardian's identical choice: the actor must be
// authorized to manage guardian records to create or remove a link,
// regardless of which side (student or prospect) is being linked.
async function authorizeLinkMutation(tenantId: string) {
  const permission = await requirePermission({
    tenantId,
    permissionCode: GUARDIAN_PERMISSION_CODE,
    moduleSlug: MODULE_SLUG,
    allowSetupTenant: true,
  });

  if (!permission.ok) {
    return permission;
  }

  if (permission.data.actor.isPlatformActor) {
    return fail(
      "FORBIDDEN",
      "School tenant guardian records require a matching school tenant membership.",
    );
  }

  return permission;
}

function validationFailure(
  fieldErrors: Record<string, string[]>,
): ProspectRecordActionState {
  return fail("VALIDATION_FAILED", "Check the highlighted fields.", {
    fieldErrors,
  });
}

// ActionResult<never>, not ProspectRecordActionState - this always returns
// a failure branch, and the narrower type lets it be reused by actions with
// a different success-data shape (e.g. updateProspectPhoto below), matching
// id-card-actions.ts's identical mapStudentRecordRpcError precedent.
function mapProspectRecordRpcError(message: string): ActionResult<never> {
  if (message.includes("PROSPECT_RECORD_NOT_FOUND")) {
    return fail("VALIDATION_FAILED", "Choose a valid prospect record.", {
      fieldErrors: { id: ["Choose a valid prospect record."] },
    });
  }

  if (message.includes("PROSPECT_RECORD_ALREADY_ARCHIVED")) {
    return fail("CONFLICT", "This prospect record is already archived.");
  }

  if (message.includes("PROSPECT_RECORD_NOT_ARCHIVED")) {
    return fail("CONFLICT", "Archive this prospect record before deleting it.");
  }

  if (message.includes("PROSPECT_RECORD_TENANT_NOT_FOUND")) {
    return fail("VALIDATION_FAILED", "Choose a valid school workspace.", {
      fieldErrors: {
        tenantId: ["Choose a valid school workspace."],
        tenantSlug: ["Choose a valid tenant route."],
      },
    });
  }

  if (
    message.includes("PROSPECT_RECORD_TENANT_SUSPENDED") ||
    message.includes("PROSPECT_RECORD_TENANT_NOT_ACTIVE")
  ) {
    return fail(
      "TENANT_NOT_ACTIVE",
      "This workspace is unavailable for edits right now.",
    );
  }

  if (
    message.includes("PROSPECT_RECORD_FORBIDDEN") ||
    message.includes("PROSPECT_RECORD_PROFILE_REQUIRED")
  ) {
    return fail(
      "FORBIDDEN",
      "School tenant prospect records require a matching school tenant membership.",
    );
  }

  if (message.includes("PROSPECT_RECORD_MODULE_DISABLED")) {
    return fail("MODULE_DISABLED", "Records is not enabled for this tenant.");
  }

  if (message.includes("PROSPECT_RECORD_INVALID_PAYLOAD")) {
    return fail("VALIDATION_FAILED", "Check the highlighted fields.");
  }

  if (message.includes("PROSPECT_RECORD_DUPLICATE_EMAIL")) {
    const duplicateMessage = "A prospect with this email already exists.";
    return fail("VALIDATION_FAILED", duplicateMessage, {
      fieldErrors: { email: [duplicateMessage] },
    });
  }

  if (message.includes("PROSPECT_RECORD_INVALID_PHOTO_PATH")) {
    return fail(
      "VALIDATION_FAILED",
      "That photo upload didn't complete correctly - try uploading it again.",
    );
  }

  return fail("INTERNAL_ERROR", "The record could not be saved.");
}

function mapGuardianLinkRpcError(message: string): ProspectRecordActionState {
  if (message.includes("GUARDIAN_RECORD_LINK_ALREADY_EXISTS")) {
    return fail(
      "VALIDATION_FAILED",
      "This guardian is already linked to this prospect.",
    );
  }

  if (message.includes("GUARDIAN_RECORD_LINK_NOT_FOUND")) {
    return fail("VALIDATION_FAILED", "Choose a valid prospect-guardian link.");
  }

  if (message.includes("GUARDIAN_RECORD_PROSPECT_NOT_FOUND")) {
    return fail("VALIDATION_FAILED", "Choose a valid prospect.", {
      fieldErrors: { prospectId: ["Choose a valid prospect."] },
    });
  }

  if (message.includes("GUARDIAN_RECORD_NOT_FOUND")) {
    return fail("VALIDATION_FAILED", "Choose a valid guardian record.", {
      fieldErrors: { guardianId: ["Choose a valid guardian record."] },
    });
  }

  if (message.includes("PROSPECT_RECORD_ALREADY_ARCHIVED")) {
    return fail("CONFLICT", "This prospect record is already archived.");
  }

  if (message.includes("GUARDIAN_RECORD_ALREADY_ARCHIVED")) {
    return fail("CONFLICT", "This guardian record is already archived.");
  }

  if (message.includes("GUARDIAN_RECORD_SCOPE_DENIED")) {
    return fail(
      "SCOPE_DENIED",
      "This guardian is outside your assigned academic scope.",
    );
  }

  if (message.includes("GUARDIAN_RECORD_TENANT_NOT_FOUND")) {
    return fail("VALIDATION_FAILED", "Choose a valid school workspace.");
  }

  if (
    message.includes("GUARDIAN_RECORD_TENANT_SUSPENDED") ||
    message.includes("GUARDIAN_RECORD_TENANT_NOT_ACTIVE")
  ) {
    return fail(
      "TENANT_NOT_ACTIVE",
      "This workspace is unavailable for edits right now.",
    );
  }

  if (
    message.includes("GUARDIAN_RECORD_FORBIDDEN") ||
    message.includes("GUARDIAN_RECORD_PROFILE_REQUIRED")
  ) {
    return fail(
      "FORBIDDEN",
      "School tenant guardian records require a matching school tenant membership.",
    );
  }

  if (message.includes("GUARDIAN_RECORD_MODULE_DISABLED")) {
    return fail("MODULE_DISABLED", "Records is not enabled for this tenant.");
  }

  if (message.includes("GUARDIAN_RECORD_INVALID_PAYLOAD")) {
    return fail("VALIDATION_FAILED", "Check the highlighted fields.");
  }

  return fail("INTERNAL_ERROR", "The link could not be saved.");
}

function rpcRow(data: unknown): ProspectRpcRow | null {
  const row = Array.isArray(data) ? data[0] : data;
  if (row && typeof (row as ProspectRpcRow).id === "string") {
    return row as ProspectRpcRow;
  }
  return null;
}

export async function createProspect(
  _previousState: ProspectRecordActionState,
  formData: FormData,
): Promise<ProspectRecordActionState> {
  const parsed = createProspectSchema.safeParse({
    tenantId: formData.get("tenantId"),
    tenantSlug: formData.get("tenantSlug"),
    firstName: formData.get("firstName"),
    lastName: formData.get("lastName"),
    email: formData.get("email"),
    phone: formData.get("phone"),
    dateOfBirth: formData.get("dateOfBirth"),
  });

  if (!parsed.success) {
    return validationFailure(parsed.error.flatten().fieldErrors);
  }

  const permission = await authorizeProspectMutation(parsed.data.tenantId);
  if (!permission.ok) {
    return permission;
  }

  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc("create_prospect_record", {
    p_tenant_id: parsed.data.tenantId,
    p_tenant_slug: parsed.data.tenantSlug,
    p_payload: {
      first_name: parsed.data.firstName,
      last_name: parsed.data.lastName,
      email: parsed.data.email,
      phone: parsed.data.phone,
      date_of_birth: parsed.data.dateOfBirth,
    },
  });

  if (error) {
    return mapProspectRecordRpcError(error.message);
  }

  const row = rpcRow(data);
  if (!row) {
    return fail("INTERNAL_ERROR", "The record could not be saved.");
  }

  revalidatePath(prospectsPath(parsed.data.tenantSlug));

  return ok({ id: row.id }, "Prospect record created.");
}

export async function updateProspect(
  _previousState: ProspectRecordActionState,
  formData: FormData,
): Promise<ProspectRecordActionState> {
  const parsed = updateProspectSchema.safeParse({
    tenantId: formData.get("tenantId"),
    tenantSlug: formData.get("tenantSlug"),
    id: formData.get("id"),
    firstName: formData.get("firstName"),
    lastName: formData.get("lastName"),
    email: formData.get("email"),
    phone: formData.get("phone"),
    dateOfBirth: formData.get("dateOfBirth"),
    status: formData.get("status"),
    eligibilityStatus: formData.get("eligibilityStatus"),
  });

  if (!parsed.success) {
    return validationFailure(parsed.error.flatten().fieldErrors);
  }

  const permission = await authorizeProspectMutation(parsed.data.tenantId);
  if (!permission.ok) {
    return permission;
  }

  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc("update_prospect_record", {
    p_tenant_id: parsed.data.tenantId,
    p_tenant_slug: parsed.data.tenantSlug,
    p_id: parsed.data.id,
    p_payload: {
      first_name: parsed.data.firstName,
      last_name: parsed.data.lastName,
      email: parsed.data.email,
      phone: parsed.data.phone,
      date_of_birth: parsed.data.dateOfBirth,
      status: parsed.data.status,
      eligibility_status: parsed.data.eligibilityStatus,
    },
  });

  if (error) {
    return mapProspectRecordRpcError(error.message);
  }

  const row = rpcRow(data);
  if (!row) {
    return fail("INTERNAL_ERROR", "The record could not be saved.");
  }

  revalidatePath(prospectsPath(parsed.data.tenantSlug));

  return ok({ id: row.id }, "Prospect record updated.");
}

export async function archiveProspect(
  _previousState: ProspectRecordActionState,
  formData: FormData,
): Promise<ProspectRecordActionState> {
  const parsed = archiveProspectSchema.safeParse({
    tenantId: formData.get("tenantId"),
    tenantSlug: formData.get("tenantSlug"),
    id: formData.get("id"),
  });

  if (!parsed.success) {
    return validationFailure(parsed.error.flatten().fieldErrors);
  }

  const permission = await authorizeProspectMutation(parsed.data.tenantId);
  if (!permission.ok) {
    return permission;
  }

  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc("archive_prospect_record", {
    p_tenant_id: parsed.data.tenantId,
    p_tenant_slug: parsed.data.tenantSlug,
    p_id: parsed.data.id,
  });

  if (error) {
    return mapProspectRecordRpcError(error.message);
  }

  const row = rpcRow(data);
  if (!row) {
    return fail("INTERNAL_ERROR", "The record could not be archived.");
  }

  revalidatePath(prospectsPath(parsed.data.tenantSlug));

  return ok({ id: row.id }, "Prospect record archived.");
}

export async function bulkArchiveProspects(input: {
  tenantId: string;
  tenantSlug: string;
  ids: string[];
}): Promise<ActionResult<{ archivedCount: number; failedCount: number }>> {
  const parsed = bulkArchiveProspectSchema.safeParse(input);
  if (!parsed.success) {
    return fail("VALIDATION_FAILED", "Select at least one prospect.");
  }

  const permission = await authorizeProspectMutation(parsed.data.tenantId);
  if (!permission.ok) {
    return permission;
  }

  const supabase = await createServerSupabaseClient();
  let archivedCount = 0;
  let failedCount = 0;

  for (const id of parsed.data.ids) {
    const { data, error } = await supabase.rpc("archive_prospect_record", {
      p_tenant_id: parsed.data.tenantId,
      p_tenant_slug: parsed.data.tenantSlug,
      p_id: id,
    });

    if (error || !rpcRow(data)) {
      failedCount += 1;
      continue;
    }

    archivedCount += 1;
  }

  revalidatePath(prospectsPath(parsed.data.tenantSlug));

  if (archivedCount === 0) {
    return fail(
      "INTERNAL_ERROR",
      "None of the selected prospects could be archived.",
    );
  }

  const message =
    failedCount > 0
      ? `${archivedCount} archived, ${failedCount} could not be updated.`
      : `${archivedCount} prospect${archivedCount === 1 ? "" : "s"} archived.`;

  return ok({ archivedCount, failedCount }, message);
}

export async function deleteProspect(
  _previousState: ProspectRecordActionState,
  formData: FormData,
): Promise<ProspectRecordActionState> {
  const parsed = deleteProspectSchema.safeParse({
    tenantId: formData.get("tenantId"),
    tenantSlug: formData.get("tenantSlug"),
    id: formData.get("id"),
  });

  if (!parsed.success) {
    return validationFailure(parsed.error.flatten().fieldErrors);
  }

  const permission = await authorizeProspectMutation(parsed.data.tenantId);
  if (!permission.ok) {
    return permission;
  }

  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc("delete_prospect_record", {
    p_tenant_id: parsed.data.tenantId,
    p_tenant_slug: parsed.data.tenantSlug,
    p_id: parsed.data.id,
  });

  if (error) {
    return mapProspectRecordRpcError(error.message);
  }

  const row = rpcRow(data);
  if (!row) {
    return fail("INTERNAL_ERROR", "The record could not be deleted.");
  }

  revalidatePath(prospectsPath(parsed.data.tenantSlug));

  return ok({ id: row.id }, "Prospect record permanently deleted.");
}

export async function linkProspectGuardian(
  _previousState: ProspectRecordActionState,
  formData: FormData,
): Promise<ProspectRecordActionState> {
  const parsed = linkProspectGuardianSchema.safeParse({
    tenantId: formData.get("tenantId"),
    tenantSlug: formData.get("tenantSlug"),
    prospectId: formData.get("prospectId"),
    guardianId: formData.get("guardianId"),
    relationshipLabel: formData.get("relationshipLabel"),
    isPrimaryContact: formData.get("isPrimaryContact"),
  });

  if (!parsed.success) {
    return validationFailure(parsed.error.flatten().fieldErrors);
  }

  const permission = await authorizeLinkMutation(parsed.data.tenantId);
  if (!permission.ok) {
    return permission;
  }

  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc("link_prospect_guardian", {
    p_tenant_id: parsed.data.tenantId,
    p_tenant_slug: parsed.data.tenantSlug,
    p_prospect_id: parsed.data.prospectId,
    p_guardian_id: parsed.data.guardianId,
    p_relationship_label: parsed.data.relationshipLabel,
    p_is_primary_contact: parsed.data.isPrimaryContact,
  });

  if (error) {
    return mapGuardianLinkRpcError(error.message);
  }

  const row = rpcRow(data);
  if (!row) {
    return fail("INTERNAL_ERROR", "The link could not be saved.");
  }

  revalidatePath(prospectsPath(parsed.data.tenantSlug));

  return ok({ id: row.id }, "Guardian linked to prospect.");
}

export async function unlinkProspectGuardian(
  _previousState: ProspectRecordActionState,
  formData: FormData,
): Promise<ProspectRecordActionState> {
  const parsed = unlinkProspectGuardianSchema.safeParse({
    tenantId: formData.get("tenantId"),
    tenantSlug: formData.get("tenantSlug"),
    linkId: formData.get("linkId"),
  });

  if (!parsed.success) {
    return validationFailure(parsed.error.flatten().fieldErrors);
  }

  const permission = await authorizeLinkMutation(parsed.data.tenantId);
  if (!permission.ok) {
    return permission;
  }

  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc("unlink_prospect_guardian", {
    p_tenant_id: parsed.data.tenantId,
    p_tenant_slug: parsed.data.tenantSlug,
    p_link_id: parsed.data.linkId,
  });

  if (error) {
    return mapGuardianLinkRpcError(error.message);
  }

  const row = rpcRow(data);
  if (!row) {
    return fail("INTERNAL_ERROR", "The link could not be removed.");
  }

  revalidatePath(prospectsPath(parsed.data.tenantSlug));

  return ok({ id: row.id }, "Guardian unlinked from prospect.");
}

export type UpdateProspectPhotoActionData = {
  prospectId: string;
  photoPath: string | null;
};
export type UpdateProspectPhotoActionState =
  ActionResult<UpdateProspectPhotoActionData>;

type PhotoRpcRow = { prospect_id: string; photo_path: string | null };

function photoRpcRow(data: unknown): PhotoRpcRow | null {
  const row = Array.isArray(data) ? data[0] : data;
  if (row && typeof (row as PhotoRpcRow).prospect_id === "string") {
    return row as PhotoRpcRow;
  }
  return null;
}

// Records avatars follow-up: mirrors updateStudentPhoto's (id-card-actions.ts)
// upload-then-persist-the-path shape exactly - the client already uploaded
// the file directly to the prospect-photos bucket (browser Supabase client)
// before calling this; this action only validates and persists the
// resulting path, or clears it (photoPath: null).
export async function updateProspectPhoto(input: {
  tenantId: string;
  tenantSlug: string;
  prospectId: string;
  photoPath: string | null;
}): Promise<UpdateProspectPhotoActionState> {
  const parsed = updateProspectPhotoSchema.safeParse(input);
  if (!parsed.success) {
    return fail("VALIDATION_FAILED", "Choose a valid prospect.");
  }

  const permission = await authorizeProspectMutation(parsed.data.tenantId);
  if (!permission.ok) return permission;

  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc("update_prospect_photo", {
    p_tenant_id: parsed.data.tenantId,
    p_tenant_slug: parsed.data.tenantSlug,
    p_prospect_id: parsed.data.prospectId,
    p_photo_path: parsed.data.photoPath,
  });

  if (error) {
    return attachDebugDetail(
      mapProspectRecordRpcError(error.message),
      error.message,
    );
  }

  const row = photoRpcRow(data);
  if (!row) return fail("INTERNAL_ERROR", "This could not be completed.");

  revalidatePath(prospectsPath(parsed.data.tenantSlug));

  return ok(
    { prospectId: row.prospect_id, photoPath: row.photo_path },
    row.photo_path ? "Photo updated." : "Photo removed.",
  );
}
