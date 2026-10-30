"use server";

import { revalidatePath } from "next/cache";

import { requirePermission } from "@/lib/authorization/permissions";
import { fail, ok } from "@/lib/errors/action-result";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { AUDIT_ENTITY_TYPES } from "@/lib/audit/events";
import type { AcademicStructureActionState } from "@/features/academic-structure/action-states";
import {
  academicLevelCreateSchema,
  academicLevelUpdateSchema,
  academicSessionCreateSchema,
  academicSessionUpdateSchema,
  academicStructureArchiveSchema,
  academicTermCreateSchema,
  academicTermUpdateSchema,
  departmentCreateSchema,
  departmentUpdateSchema,
  levelCategoryCreateSchema,
  subjectCreateSchema,
  subjectUpdateSchema,
} from "@/features/academic-structure/schemas";

const PERMISSION_CODE = "academic_structure.manage";

type MutationContext = {
  tenantId: string;
  tenantSlug: string;
  entityType: string;
};

type AcademicStructureRpcRow = { id: string };

type RpcErrorOptions = {
  duplicateField?: string;
  duplicateMessage?: string;
  notFoundMessage?: string;
};

function academicStructurePath(tenantSlug: string) {
  return `/${tenantSlug}/academic-structure`;
}

async function authorizeMutation(tenantId: string) {
  const permission = await requirePermission({
    tenantId,
    permissionCode: PERMISSION_CODE,
    allowSetupTenant: true,
  });

  if (!permission.ok) {
    return permission;
  }

  if (permission.data.actor.isPlatformActor) {
    return fail(
      "FORBIDDEN",
      "School tenant academic structure requires a matching school tenant membership.",
    );
  }

  return permission;
}

function duplicateFailure(field: string, message: string) {
  return fail("VALIDATION_FAILED", message, {
    fieldErrors: { [field]: [message] },
  });
}

function termDateRangeFailure(message: string): AcademicStructureActionState {
  return fail("VALIDATION_FAILED", message, {
    fieldErrors: { startDate: [message], endDate: [message] },
  });
}

function validationFailure(
  fieldErrors: Record<string, string[]>,
): AcademicStructureActionState {
  return fail("VALIDATION_FAILED", "Check the highlighted fields.", {
    fieldErrors,
  });
}

// The write RPCs raise stable, prefixed exception codes. Map each back to the
// exact ActionResult shape (code, message, fieldErrors keys) the UI already
// handles, so migrating the write path off direct DML is invisible to callers.
function mapAcademicStructureRpcError(
  message: string,
  options: RpcErrorOptions,
): AcademicStructureActionState {
  if (message.includes("ACADEMIC_STRUCTURE_DUPLICATE_")) {
    if (options.duplicateField) {
      return duplicateFailure(
        options.duplicateField,
        options.duplicateMessage ?? "A record with this value already exists.",
      );
    }
    return fail(
      "VALIDATION_FAILED",
      "A record with this value already exists.",
    );
  }

  if (message.includes("ACADEMIC_STRUCTURE_INVALID_SESSION")) {
    return fail("VALIDATION_FAILED", "Choose a valid session.", {
      fieldErrors: { sessionId: ["Choose a valid session."] },
    });
  }

  if (message.includes("ACADEMIC_STRUCTURE_TERM_DATE_RANGE")) {
    return termDateRangeFailure(
      "Term dates must fall within the session's date range.",
    );
  }

  if (message.includes("ACADEMIC_STRUCTURE_INVALID_DEPARTMENT")) {
    return fail("VALIDATION_FAILED", "Choose a valid department.", {
      fieldErrors: { departmentId: ["Choose a valid department."] },
    });
  }

  if (message.includes("ACADEMIC_STRUCTURE_INVALID_CATEGORY")) {
    return fail("VALIDATION_FAILED", "Choose a valid category.", {
      fieldErrors: { categoryId: ["Choose a valid category."] },
    });
  }

  if (message.includes("ACADEMIC_STRUCTURE_INVALID_PAYLOAD")) {
    return fail("VALIDATION_FAILED", "Check the highlighted fields.");
  }

  if (message.includes("ACADEMIC_STRUCTURE_ALREADY_ARCHIVED")) {
    return fail("CONFLICT", "This record is already archived.");
  }

  if (message.includes("ACADEMIC_STRUCTURE_NOT_FOUND")) {
    const notFound = options.notFoundMessage ?? "Choose a valid record.";
    return fail("VALIDATION_FAILED", notFound, {
      fieldErrors: { id: [notFound] },
    });
  }

  if (message.includes("ACADEMIC_STRUCTURE_TENANT_NOT_FOUND")) {
    return fail("VALIDATION_FAILED", "Choose a valid school workspace.", {
      fieldErrors: {
        tenantId: ["Choose a valid school workspace."],
        tenantSlug: ["Choose a valid tenant route."],
      },
    });
  }

  if (
    message.includes("ACADEMIC_STRUCTURE_TENANT_SUSPENDED") ||
    message.includes("ACADEMIC_STRUCTURE_TENANT_NOT_ACTIVE")
  ) {
    return fail(
      "TENANT_NOT_ACTIVE",
      "This workspace is unavailable for edits right now.",
    );
  }

  if (
    message.includes("ACADEMIC_STRUCTURE_FORBIDDEN") ||
    message.includes("ACADEMIC_STRUCTURE_PROFILE_REQUIRED")
  ) {
    return fail(
      "FORBIDDEN",
      "School tenant academic structure requires a matching school tenant membership.",
    );
  }

  if (message.includes("ACADEMIC_STRUCTURE_AUDIT_MODULE_NOT_FOUND")) {
    return fail(
      "AUDIT_WRITE_FAILED",
      "The record was not saved because the audit module could not be resolved.",
    );
  }

  return fail("INTERNAL_ERROR", "The record could not be saved.");
}

function rpcRow(data: unknown): AcademicStructureRpcRow | null {
  const row = Array.isArray(data) ? data[0] : data;
  if (row && typeof (row as AcademicStructureRpcRow).id === "string") {
    return row as AcademicStructureRpcRow;
  }
  return null;
}

async function createAcademicStructureRow(
  context: MutationContext,
  insertPayload: Record<string, unknown>,
  options: { duplicateField?: string; duplicateMessage?: string } = {},
): Promise<AcademicStructureActionState> {
  const permission = await authorizeMutation(context.tenantId);
  if (!permission.ok) {
    return permission;
  }

  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc("create_academic_structure_row", {
    p_entity_type: context.entityType,
    p_tenant_id: context.tenantId,
    p_tenant_slug: context.tenantSlug,
    p_payload: insertPayload,
  });

  if (error) {
    return mapAcademicStructureRpcError(error.message, options);
  }

  const row = rpcRow(data);
  if (!row) {
    return fail("INTERNAL_ERROR", "The record could not be saved.");
  }

  revalidatePath(academicStructurePath(context.tenantSlug));

  return ok({ id: row.id }, "Record created.");
}

async function updateAcademicStructureRow(
  context: MutationContext,
  id: string,
  updatePayload: Record<string, unknown>,
  options: { duplicateField?: string; duplicateMessage?: string } = {},
): Promise<AcademicStructureActionState> {
  const permission = await authorizeMutation(context.tenantId);
  if (!permission.ok) {
    return permission;
  }

  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc("update_academic_structure_row", {
    p_entity_type: context.entityType,
    p_tenant_id: context.tenantId,
    p_tenant_slug: context.tenantSlug,
    p_id: id,
    p_payload: updatePayload,
  });

  if (error) {
    return mapAcademicStructureRpcError(error.message, {
      ...options,
      notFoundMessage: "Choose a valid record to update.",
    });
  }

  const row = rpcRow(data);
  if (!row) {
    return fail("INTERNAL_ERROR", "The record could not be saved.");
  }

  revalidatePath(academicStructurePath(context.tenantSlug));

  return ok({ id: row.id }, "Record updated.");
}

async function archiveAcademicStructureRow(
  context: MutationContext,
  id: string,
): Promise<AcademicStructureActionState> {
  const permission = await authorizeMutation(context.tenantId);
  if (!permission.ok) {
    return permission;
  }

  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc("archive_academic_structure_row", {
    p_entity_type: context.entityType,
    p_tenant_id: context.tenantId,
    p_tenant_slug: context.tenantSlug,
    p_id: id,
  });

  if (error) {
    return mapAcademicStructureRpcError(error.message, {
      notFoundMessage: "Choose a valid record to archive.",
    });
  }

  const row = rpcRow(data);
  if (!row) {
    return fail("INTERNAL_ERROR", "The record could not be archived.");
  }

  revalidatePath(academicStructurePath(context.tenantSlug));

  return ok({ id: row.id }, "Record archived.");
}

export async function createAcademicSession(
  _previousState: AcademicStructureActionState,
  formData: FormData,
): Promise<AcademicStructureActionState> {
  const parsed = academicSessionCreateSchema.safeParse({
    tenantId: formData.get("tenantId"),
    tenantSlug: formData.get("tenantSlug"),
    name: formData.get("name"),
    startDate: formData.get("startDate"),
    endDate: formData.get("endDate"),
  });

  if (!parsed.success) {
    return validationFailure(parsed.error.flatten().fieldErrors);
  }

  return createAcademicStructureRow(
    {
      tenantId: parsed.data.tenantId,
      tenantSlug: parsed.data.tenantSlug,
      entityType: AUDIT_ENTITY_TYPES.ACADEMIC_SESSION,
    },
    {
      name: parsed.data.name,
      start_date: parsed.data.startDate,
      end_date: parsed.data.endDate,
    },
    {
      duplicateField: "name",
      duplicateMessage: "A session with this name already exists.",
    },
  );
}

export async function updateAcademicSession(
  _previousState: AcademicStructureActionState,
  formData: FormData,
): Promise<AcademicStructureActionState> {
  const parsed = academicSessionUpdateSchema.safeParse({
    tenantId: formData.get("tenantId"),
    tenantSlug: formData.get("tenantSlug"),
    id: formData.get("id"),
    name: formData.get("name"),
    startDate: formData.get("startDate"),
    endDate: formData.get("endDate"),
    status: formData.get("status"),
  });

  if (!parsed.success) {
    return validationFailure(parsed.error.flatten().fieldErrors);
  }

  return updateAcademicStructureRow(
    {
      tenantId: parsed.data.tenantId,
      tenantSlug: parsed.data.tenantSlug,
      entityType: AUDIT_ENTITY_TYPES.ACADEMIC_SESSION,
    },
    parsed.data.id,
    {
      name: parsed.data.name,
      start_date: parsed.data.startDate,
      end_date: parsed.data.endDate,
      status: parsed.data.status,
    },
    {
      duplicateField: "name",
      duplicateMessage: "A session with this name already exists.",
    },
  );
}

export async function archiveAcademicSession(
  _previousState: AcademicStructureActionState,
  formData: FormData,
): Promise<AcademicStructureActionState> {
  const parsed = academicStructureArchiveSchema.safeParse({
    tenantId: formData.get("tenantId"),
    tenantSlug: formData.get("tenantSlug"),
    id: formData.get("id"),
  });

  if (!parsed.success) {
    return validationFailure(parsed.error.flatten().fieldErrors);
  }

  return archiveAcademicStructureRow(
    {
      tenantId: parsed.data.tenantId,
      tenantSlug: parsed.data.tenantSlug,
      entityType: AUDIT_ENTITY_TYPES.ACADEMIC_SESSION,
    },
    parsed.data.id,
  );
}

export async function createAcademicTerm(
  _previousState: AcademicStructureActionState,
  formData: FormData,
): Promise<AcademicStructureActionState> {
  const parsed = academicTermCreateSchema.safeParse({
    tenantId: formData.get("tenantId"),
    tenantSlug: formData.get("tenantSlug"),
    sessionId: formData.get("sessionId"),
    name: formData.get("name"),
    sequence: formData.get("sequence"),
    startDate: formData.get("startDate"),
    endDate: formData.get("endDate"),
  });

  if (!parsed.success) {
    return validationFailure(parsed.error.flatten().fieldErrors);
  }

  return createAcademicStructureRow(
    {
      tenantId: parsed.data.tenantId,
      tenantSlug: parsed.data.tenantSlug,
      entityType: AUDIT_ENTITY_TYPES.ACADEMIC_TERM,
    },
    {
      session_id: parsed.data.sessionId,
      name: parsed.data.name,
      sequence: parsed.data.sequence,
      start_date: parsed.data.startDate,
      end_date: parsed.data.endDate,
    },
    {
      duplicateField: "sequence",
      duplicateMessage:
        "Another term in this session already uses that sequence.",
    },
  );
}

export async function updateAcademicTerm(
  _previousState: AcademicStructureActionState,
  formData: FormData,
): Promise<AcademicStructureActionState> {
  const parsed = academicTermUpdateSchema.safeParse({
    tenantId: formData.get("tenantId"),
    tenantSlug: formData.get("tenantSlug"),
    id: formData.get("id"),
    sessionId: formData.get("sessionId"),
    name: formData.get("name"),
    sequence: formData.get("sequence"),
    startDate: formData.get("startDate"),
    endDate: formData.get("endDate"),
    status: formData.get("status"),
  });

  if (!parsed.success) {
    return validationFailure(parsed.error.flatten().fieldErrors);
  }

  return updateAcademicStructureRow(
    {
      tenantId: parsed.data.tenantId,
      tenantSlug: parsed.data.tenantSlug,
      entityType: AUDIT_ENTITY_TYPES.ACADEMIC_TERM,
    },
    parsed.data.id,
    {
      session_id: parsed.data.sessionId,
      name: parsed.data.name,
      sequence: parsed.data.sequence,
      start_date: parsed.data.startDate,
      end_date: parsed.data.endDate,
      status: parsed.data.status,
    },
    {
      duplicateField: "sequence",
      duplicateMessage:
        "Another term in this session already uses that sequence.",
    },
  );
}

export async function archiveAcademicTerm(
  _previousState: AcademicStructureActionState,
  formData: FormData,
): Promise<AcademicStructureActionState> {
  const parsed = academicStructureArchiveSchema.safeParse({
    tenantId: formData.get("tenantId"),
    tenantSlug: formData.get("tenantSlug"),
    id: formData.get("id"),
  });

  if (!parsed.success) {
    return validationFailure(parsed.error.flatten().fieldErrors);
  }

  return archiveAcademicStructureRow(
    {
      tenantId: parsed.data.tenantId,
      tenantSlug: parsed.data.tenantSlug,
      entityType: AUDIT_ENTITY_TYPES.ACADEMIC_TERM,
    },
    parsed.data.id,
  );
}

export async function createAcademicLevel(
  _previousState: AcademicStructureActionState,
  formData: FormData,
): Promise<AcademicStructureActionState> {
  const parsed = academicLevelCreateSchema.safeParse({
    tenantId: formData.get("tenantId"),
    tenantSlug: formData.get("tenantSlug"),
    name: formData.get("name"),
    categoryId: formData.get("categoryId"),
    sequence: formData.get("sequence"),
  });

  if (!parsed.success) {
    return validationFailure(parsed.error.flatten().fieldErrors);
  }

  return createAcademicStructureRow(
    {
      tenantId: parsed.data.tenantId,
      tenantSlug: parsed.data.tenantSlug,
      entityType: AUDIT_ENTITY_TYPES.ACADEMIC_LEVEL,
    },
    {
      name: parsed.data.name,
      category_id: parsed.data.categoryId,
      sequence: parsed.data.sequence,
    },
    {
      duplicateField: "name",
      duplicateMessage: "A level with this name already exists.",
    },
  );
}

export async function updateAcademicLevel(
  _previousState: AcademicStructureActionState,
  formData: FormData,
): Promise<AcademicStructureActionState> {
  const parsed = academicLevelUpdateSchema.safeParse({
    tenantId: formData.get("tenantId"),
    tenantSlug: formData.get("tenantSlug"),
    id: formData.get("id"),
    name: formData.get("name"),
    categoryId: formData.get("categoryId"),
    sequence: formData.get("sequence"),
  });

  if (!parsed.success) {
    return validationFailure(parsed.error.flatten().fieldErrors);
  }

  return updateAcademicStructureRow(
    {
      tenantId: parsed.data.tenantId,
      tenantSlug: parsed.data.tenantSlug,
      entityType: AUDIT_ENTITY_TYPES.ACADEMIC_LEVEL,
    },
    parsed.data.id,
    {
      name: parsed.data.name,
      category_id: parsed.data.categoryId,
      sequence: parsed.data.sequence,
    },
    {
      duplicateField: "name",
      duplicateMessage: "A level with this name already exists.",
    },
  );
}

export async function archiveAcademicLevel(
  _previousState: AcademicStructureActionState,
  formData: FormData,
): Promise<AcademicStructureActionState> {
  const parsed = academicStructureArchiveSchema.safeParse({
    tenantId: formData.get("tenantId"),
    tenantSlug: formData.get("tenantSlug"),
    id: formData.get("id"),
  });

  if (!parsed.success) {
    return validationFailure(parsed.error.flatten().fieldErrors);
  }

  return archiveAcademicStructureRow(
    {
      tenantId: parsed.data.tenantId,
      tenantSlug: parsed.data.tenantSlug,
      entityType: AUDIT_ENTITY_TYPES.ACADEMIC_LEVEL,
    },
    parsed.data.id,
  );
}

export async function createDepartment(
  _previousState: AcademicStructureActionState,
  formData: FormData,
): Promise<AcademicStructureActionState> {
  const parsed = departmentCreateSchema.safeParse({
    tenantId: formData.get("tenantId"),
    tenantSlug: formData.get("tenantSlug"),
    name: formData.get("name"),
  });

  if (!parsed.success) {
    return validationFailure(parsed.error.flatten().fieldErrors);
  }

  return createAcademicStructureRow(
    {
      tenantId: parsed.data.tenantId,
      tenantSlug: parsed.data.tenantSlug,
      entityType: AUDIT_ENTITY_TYPES.DEPARTMENT,
    },
    { name: parsed.data.name },
    {
      duplicateField: "name",
      duplicateMessage: "A department with this name already exists.",
    },
  );
}

export async function updateDepartment(
  _previousState: AcademicStructureActionState,
  formData: FormData,
): Promise<AcademicStructureActionState> {
  const parsed = departmentUpdateSchema.safeParse({
    tenantId: formData.get("tenantId"),
    tenantSlug: formData.get("tenantSlug"),
    id: formData.get("id"),
    name: formData.get("name"),
  });

  if (!parsed.success) {
    return validationFailure(parsed.error.flatten().fieldErrors);
  }

  return updateAcademicStructureRow(
    {
      tenantId: parsed.data.tenantId,
      tenantSlug: parsed.data.tenantSlug,
      entityType: AUDIT_ENTITY_TYPES.DEPARTMENT,
    },
    parsed.data.id,
    { name: parsed.data.name },
    {
      duplicateField: "name",
      duplicateMessage: "A department with this name already exists.",
    },
  );
}

export async function archiveDepartment(
  _previousState: AcademicStructureActionState,
  formData: FormData,
): Promise<AcademicStructureActionState> {
  const parsed = academicStructureArchiveSchema.safeParse({
    tenantId: formData.get("tenantId"),
    tenantSlug: formData.get("tenantSlug"),
    id: formData.get("id"),
  });

  if (!parsed.success) {
    return validationFailure(parsed.error.flatten().fieldErrors);
  }

  return archiveAcademicStructureRow(
    {
      tenantId: parsed.data.tenantId,
      tenantSlug: parsed.data.tenantSlug,
      entityType: AUDIT_ENTITY_TYPES.DEPARTMENT,
    },
    parsed.data.id,
  );
}

export async function createSubject(
  _previousState: AcademicStructureActionState,
  formData: FormData,
): Promise<AcademicStructureActionState> {
  const parsed = subjectCreateSchema.safeParse({
    tenantId: formData.get("tenantId"),
    tenantSlug: formData.get("tenantSlug"),
    name: formData.get("name"),
    departmentId: formData.get("departmentId"),
  });

  if (!parsed.success) {
    return validationFailure(parsed.error.flatten().fieldErrors);
  }

  return createAcademicStructureRow(
    {
      tenantId: parsed.data.tenantId,
      tenantSlug: parsed.data.tenantSlug,
      entityType: AUDIT_ENTITY_TYPES.SUBJECT,
    },
    {
      name: parsed.data.name,
      department_id: parsed.data.departmentId,
    },
    {
      duplicateField: "name",
      duplicateMessage: "A subject with this name already exists.",
    },
  );
}

export async function updateSubject(
  _previousState: AcademicStructureActionState,
  formData: FormData,
): Promise<AcademicStructureActionState> {
  const parsed = subjectUpdateSchema.safeParse({
    tenantId: formData.get("tenantId"),
    tenantSlug: formData.get("tenantSlug"),
    id: formData.get("id"),
    name: formData.get("name"),
    departmentId: formData.get("departmentId"),
  });

  if (!parsed.success) {
    return validationFailure(parsed.error.flatten().fieldErrors);
  }

  return updateAcademicStructureRow(
    {
      tenantId: parsed.data.tenantId,
      tenantSlug: parsed.data.tenantSlug,
      entityType: AUDIT_ENTITY_TYPES.SUBJECT,
    },
    parsed.data.id,
    {
      name: parsed.data.name,
      department_id: parsed.data.departmentId,
    },
    {
      duplicateField: "name",
      duplicateMessage: "A subject with this name already exists.",
    },
  );
}

export async function archiveSubject(
  _previousState: AcademicStructureActionState,
  formData: FormData,
): Promise<AcademicStructureActionState> {
  const parsed = academicStructureArchiveSchema.safeParse({
    tenantId: formData.get("tenantId"),
    tenantSlug: formData.get("tenantSlug"),
    id: formData.get("id"),
  });

  if (!parsed.success) {
    return validationFailure(parsed.error.flatten().fieldErrors);
  }

  return archiveAcademicStructureRow(
    {
      tenantId: parsed.data.tenantId,
      tenantSlug: parsed.data.tenantSlug,
      entityType: AUDIT_ENTITY_TYPES.SUBJECT,
    },
    parsed.data.id,
  );
}

export async function createLevelCategory(
  _previousState: AcademicStructureActionState,
  formData: FormData,
): Promise<AcademicStructureActionState> {
  const parsed = levelCategoryCreateSchema.safeParse({
    tenantId: formData.get("tenantId"),
    tenantSlug: formData.get("tenantSlug"),
    name: formData.get("name"),
  });

  if (!parsed.success) {
    return validationFailure(parsed.error.flatten().fieldErrors);
  }

  return createAcademicStructureRow(
    {
      tenantId: parsed.data.tenantId,
      tenantSlug: parsed.data.tenantSlug,
      entityType: AUDIT_ENTITY_TYPES.LEVEL_CATEGORY,
    },
    { name: parsed.data.name },
    {
      duplicateField: "name",
      duplicateMessage: "A category with this name already exists.",
    },
  );
}

export async function archiveLevelCategory(
  _previousState: AcademicStructureActionState,
  formData: FormData,
): Promise<AcademicStructureActionState> {
  const parsed = academicStructureArchiveSchema.safeParse({
    tenantId: formData.get("tenantId"),
    tenantSlug: formData.get("tenantSlug"),
    id: formData.get("id"),
  });

  if (!parsed.success) {
    return validationFailure(parsed.error.flatten().fieldErrors);
  }

  return archiveAcademicStructureRow(
    {
      tenantId: parsed.data.tenantId,
      tenantSlug: parsed.data.tenantSlug,
      entityType: AUDIT_ENTITY_TYPES.LEVEL_CATEGORY,
    },
    parsed.data.id,
  );
}
