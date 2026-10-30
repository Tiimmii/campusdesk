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
import {
  archiveCategorySchema,
  archiveFeeStructureSchema,
  createCategorySchema,
  createFeeStructureSchema,
  deleteCategorySchema,
  deleteFeeStructureSchema,
  setFeeCategoryPaymentPlanSchema,
  updateCategorySchema,
  updateFeeStructureSchema,
  type FinanceCategoryKind,
} from "@/features/finance/finance-schemas";

const PERMISSION_CODE = "finance.fees.manage";
const MODULE_SLUG = "finance";

type FinanceActionData = { id: string };
export type FinanceActionState = ActionResult<FinanceActionData>;

type FinanceRpcRow = { id: string };

function financePath(tenantSlug: string) {
  return `/${tenantSlug}/finance`;
}

function rpcRow(data: unknown): FinanceRpcRow | null {
  const row = Array.isArray(data) ? data[0] : data;
  if (row && typeof (row as FinanceRpcRow).id === "string") {
    return row as FinanceRpcRow;
  }
  return null;
}

async function authorizeMutation(tenantId: string) {
  const permission = await requirePermission({
    tenantId,
    permissionCode: PERMISSION_CODE,
    moduleSlug: MODULE_SLUG,
    allowSetupTenant: true,
  });

  if (!permission.ok) {
    return permission;
  }

  if (permission.data.actor.isPlatformActor) {
    return fail(
      "FORBIDDEN",
      "School tenant finance configuration requires a matching school tenant membership.",
    );
  }

  return permission;
}

function validationFailure(
  fieldErrors: Record<string, string[]>,
): FinanceActionState {
  return fail("VALIDATION_FAILED", "Check the highlighted fields.", {
    fieldErrors,
  });
}

function mapFinanceRpcError(
  message: string,
  labels: { category: string; noun: string },
): FinanceActionState {
  if (message.includes("DUPLICATE_NAME")) {
    return fail(
      "VALIDATION_FAILED",
      `This ${labels.noun} name is already used.`,
      { fieldErrors: { name: ["Use a different name."] } },
    );
  }
  if (message.includes("NAME_REQUIRED")) {
    return fail("VALIDATION_FAILED", `Enter a name for this ${labels.noun}.`, {
      fieldErrors: { name: [`Enter a name for this ${labels.noun}.`] },
    });
  }
  if (message.includes("INVALID_AMOUNT")) {
    return fail(
      "VALIDATION_FAILED",
      "Enter a valid amount greater than zero.",
      {
        fieldErrors: { amount: ["Enter a valid amount greater than zero."] },
      },
    );
  }
  if (message.includes("INVALID_FEE_CATEGORY")) {
    return fail("VALIDATION_FAILED", "Choose a valid, active fee category.", {
      fieldErrors: { feeCategoryId: ["Choose a valid, active fee category."] },
    });
  }
  if (message.includes("TERM_REQUIRES_SESSION")) {
    return fail(
      "VALIDATION_FAILED",
      "Choose the academic session for this term.",
      {
        fieldErrors: {
          academicTermId: ["Choose the academic session for this term."],
        },
      },
    );
  }
  if (message.includes("INVALID_ACADEMIC_CONTEXT")) {
    return fail(
      "VALIDATION_FAILED",
      "Choose a valid session, term, level, and department for this tenant.",
    );
  }
  if (message.includes("NOT_FOUND")) {
    return fail("VALIDATION_FAILED", `Choose a valid ${labels.noun}.`);
  }
  if (message.includes("STALE")) {
    return fail(
      "CONFLICT",
      `This ${labels.noun} changed. Refresh and try again.`,
    );
  }
  if (message.includes("ALREADY_ARCHIVED")) {
    return fail("CONFLICT", `This ${labels.category} is already archived.`);
  }
  if (message.includes("HAS_FEE_STRUCTURES")) {
    return fail(
      "CONFLICT",
      "This fee category has fee structures — archive it instead of deleting, or remove those fee structures first.",
    );
  }
  if (message.includes("HAS_PAYMENTS")) {
    return fail(
      "CONFLICT",
      "This fee category has payment history — archive it instead of deleting.",
    );
  }
  if (
    message.includes("FINANCE_TENANT_SUSPENDED") ||
    message.includes("FINANCE_TENANT_NOT_ACTIVE")
  ) {
    return fail(
      "TENANT_NOT_ACTIVE",
      "This workspace is unavailable for edits right now.",
    );
  }
  if (message.includes("FINANCE_MODULE_DISABLED")) {
    return fail("MODULE_DISABLED", "Finance is not enabled for this tenant.");
  }
  if (
    message.includes("FINANCE_FORBIDDEN") ||
    message.includes("FINANCE_PROFILE_REQUIRED")
  ) {
    return fail(
      "FORBIDDEN",
      "School tenant finance configuration requires a matching school tenant membership.",
    );
  }
  if (message.includes("FINANCE_AUDIT_MODULE_NOT_FOUND")) {
    return fail(
      "AUDIT_WRITE_FAILED",
      `The ${labels.noun} was not saved because the audit module could not be resolved.`,
    );
  }
  return fail("INTERNAL_ERROR", `The ${labels.noun} could not be saved.`);
}

function formValue(formData: FormData, key: string) {
  return formData.get(key);
}

const categoryLabels: Record<
  FinanceCategoryKind,
  { category: string; noun: string }
> = {
  fee: { category: "fee category", noun: "fee category" },
  payment: { category: "payment category", noun: "payment category" },
};

function makeCreateCategoryAction(kind: FinanceCategoryKind) {
  const rpcName =
    kind === "fee" ? "create_fee_category" : "create_payment_category";
  return async function createCategory(
    _previousState: FinanceActionState,
    formData: FormData,
  ): Promise<FinanceActionState> {
    const parsed = createCategorySchema().safeParse({
      tenantId: formValue(formData, "tenantId"),
      tenantSlug: formValue(formData, "tenantSlug"),
      name: formValue(formData, "name"),
      description: formValue(formData, "description"),
    });
    if (!parsed.success)
      return validationFailure(parsed.error.flatten().fieldErrors);

    const permission = await authorizeMutation(parsed.data.tenantId);
    if (!permission.ok) return permission;

    const supabase = await createServerSupabaseClient();
    const { data, error } = await supabase.rpc(rpcName, {
      p_tenant_id: parsed.data.tenantId,
      p_tenant_slug: parsed.data.tenantSlug,
      p_payload: {
        name: parsed.data.name,
        description: parsed.data.description ?? null,
      },
    });
    if (error)
      return attachDebugDetail(
        mapFinanceRpcError(error.message, categoryLabels[kind]),
        error.message,
      );

    const row = rpcRow(data);
    if (!row)
      return fail(
        "INTERNAL_ERROR",
        `The ${categoryLabels[kind].noun} could not be saved.`,
      );

    revalidatePath(financePath(parsed.data.tenantSlug));
    return ok(
      { id: row.id },
      `${kind === "fee" ? "Fee" : "Payment"} category created.`,
    );
  };
}

function makeUpdateCategoryAction(kind: FinanceCategoryKind) {
  const rpcName =
    kind === "fee" ? "update_fee_category" : "update_payment_category";
  return async function updateCategory(
    _previousState: FinanceActionState,
    formData: FormData,
  ): Promise<FinanceActionState> {
    const parsed = updateCategorySchema(kind).safeParse({
      tenantId: formValue(formData, "tenantId"),
      tenantSlug: formValue(formData, "tenantSlug"),
      id: formValue(formData, "id"),
      expectedUpdatedAt: formValue(formData, "expectedUpdatedAt"),
      name: formValue(formData, "name"),
      description: formValue(formData, "description"),
      confirmation: formValue(formData, "confirmation"),
    });
    if (!parsed.success)
      return validationFailure(parsed.error.flatten().fieldErrors);

    const permission = await authorizeMutation(parsed.data.tenantId);
    if (!permission.ok) return permission;

    const supabase = await createServerSupabaseClient();
    const { data, error } = await supabase.rpc(rpcName, {
      p_tenant_id: parsed.data.tenantId,
      p_tenant_slug: parsed.data.tenantSlug,
      p_id: parsed.data.id,
      p_expected_updated_at: parsed.data.expectedUpdatedAt,
      p_payload: {
        name: parsed.data.name,
        description: parsed.data.description ?? null,
      },
    });
    if (error)
      return attachDebugDetail(
        mapFinanceRpcError(error.message, categoryLabels[kind]),
        error.message,
      );

    const row = rpcRow(data);
    if (!row)
      return fail(
        "INTERNAL_ERROR",
        `The ${categoryLabels[kind].noun} could not be saved.`,
      );

    revalidatePath(financePath(parsed.data.tenantSlug));
    return ok(
      { id: row.id },
      `${kind === "fee" ? "Fee" : "Payment"} category updated.`,
    );
  };
}

function makeArchiveCategoryAction(kind: FinanceCategoryKind) {
  const rpcName =
    kind === "fee" ? "archive_fee_category" : "archive_payment_category";
  return async function archiveCategory(
    _previousState: FinanceActionState,
    formData: FormData,
  ): Promise<FinanceActionState> {
    const parsed = archiveCategorySchema(kind).safeParse({
      tenantId: formValue(formData, "tenantId"),
      tenantSlug: formValue(formData, "tenantSlug"),
      id: formValue(formData, "id"),
      expectedUpdatedAt: formValue(formData, "expectedUpdatedAt"),
      confirmation: formValue(formData, "confirmation"),
    });
    if (!parsed.success)
      return validationFailure(parsed.error.flatten().fieldErrors);

    const permission = await authorizeMutation(parsed.data.tenantId);
    if (!permission.ok) return permission;

    const supabase = await createServerSupabaseClient();
    const { data, error } = await supabase.rpc(rpcName, {
      p_tenant_id: parsed.data.tenantId,
      p_tenant_slug: parsed.data.tenantSlug,
      p_id: parsed.data.id,
      p_expected_updated_at: parsed.data.expectedUpdatedAt,
    });
    if (error)
      return attachDebugDetail(
        mapFinanceRpcError(error.message, categoryLabels[kind]),
        error.message,
      );

    const row = rpcRow(data);
    if (!row)
      return fail(
        "INTERNAL_ERROR",
        `The ${categoryLabels[kind].noun} could not be archived.`,
      );

    revalidatePath(financePath(parsed.data.tenantSlug));
    return ok(
      { id: row.id },
      `${kind === "fee" ? "Fee" : "Payment"} category archived.`,
    );
  };
}

function makeDeleteCategoryAction(kind: FinanceCategoryKind) {
  const rpcName =
    kind === "fee" ? "delete_fee_category" : "delete_payment_category";
  return async function deleteCategory(
    _previousState: FinanceActionState,
    formData: FormData,
  ): Promise<FinanceActionState> {
    const parsed = deleteCategorySchema(kind).safeParse({
      tenantId: formValue(formData, "tenantId"),
      tenantSlug: formValue(formData, "tenantSlug"),
      id: formValue(formData, "id"),
      expectedUpdatedAt: formValue(formData, "expectedUpdatedAt"),
      confirmation: formValue(formData, "confirmation"),
    });
    if (!parsed.success)
      return validationFailure(parsed.error.flatten().fieldErrors);

    const permission = await authorizeMutation(parsed.data.tenantId);
    if (!permission.ok) return permission;

    const supabase = await createServerSupabaseClient();
    const { data, error } = await supabase.rpc(rpcName, {
      p_tenant_id: parsed.data.tenantId,
      p_tenant_slug: parsed.data.tenantSlug,
      p_id: parsed.data.id,
      p_expected_updated_at: parsed.data.expectedUpdatedAt,
    });
    if (error)
      return attachDebugDetail(
        mapFinanceRpcError(error.message, categoryLabels[kind]),
        error.message,
      );

    const row = rpcRow(data);
    if (!row)
      return fail(
        "INTERNAL_ERROR",
        `The ${categoryLabels[kind].noun} could not be deleted.`,
      );

    revalidatePath(financePath(parsed.data.tenantSlug));
    return ok(
      { id: row.id },
      `${kind === "fee" ? "Fee" : "Payment"} category deleted.`,
    );
  };
}

export const createFeeCategory = makeCreateCategoryAction("fee");
export const updateFeeCategory = makeUpdateCategoryAction("fee");
export const archiveFeeCategory = makeArchiveCategoryAction("fee");
export const deleteFeeCategory = makeDeleteCategoryAction("fee");

// Story 11.4: School Administrator write path for a fee category's
// installment split. Deliberately NOT bolted onto CategoryManager (that
// component's whole point is staying kind-agnostic/Paystack-unaware,
// Story 11.3's own established principle) - its own small section instead.
export async function setFeeCategoryPaymentPlan(
  _previousState: FinanceActionState,
  formData: FormData,
): Promise<FinanceActionState> {
  const parsed = setFeeCategoryPaymentPlanSchema.safeParse({
    tenantId: formValue(formData, "tenantId"),
    tenantSlug: formValue(formData, "tenantSlug"),
    feeCategoryId: formValue(formData, "feeCategoryId"),
    installmentPercentages: formValue(formData, "installmentPercentages"),
  });
  if (!parsed.success)
    return validationFailure(parsed.error.flatten().fieldErrors);

  const permission = await authorizeMutation(parsed.data.tenantId);
  if (!permission.ok) return permission;

  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc("set_fee_category_payment_plan", {
    p_tenant_id: parsed.data.tenantId,
    p_tenant_slug: parsed.data.tenantSlug,
    p_fee_category_id: parsed.data.feeCategoryId,
    p_installment_percentages: parsed.data.installmentPercentages,
  });

  if (error) {
    if (error.message.includes("FEE_CATEGORY_PAYMENT_PLAN_MUST_SUM_TO_100")) {
      return fail("VALIDATION_FAILED", "Percentages must add up to 100.", {
        fieldErrors: {
          installmentPercentages: ["Percentages must add up to 100."],
        },
      });
    }
    if (
      error.message.includes("FEE_CATEGORY_PAYMENT_PLAN_INVALID_PERCENTAGE")
    ) {
      return fail("VALIDATION_FAILED", "Enter percentages greater than zero.", {
        fieldErrors: {
          installmentPercentages: ["Enter percentages greater than zero."],
        },
      });
    }
    if (
      error.message.includes("FEE_CATEGORY_PAYMENT_PLAN_CATEGORY_NOT_FOUND")
    ) {
      return fail("VALIDATION_FAILED", "Choose a valid, active fee category.", {
        fieldErrors: {
          feeCategoryId: ["Choose a valid, active fee category."],
        },
      });
    }
    return attachDebugDetail(
      mapFinanceRpcError(error.message, {
        category: "installment plan",
        noun: "installment plan",
      }),
      error.message,
    );
  }

  const row = Array.isArray(data) ? data[0] : data;
  if (!row || typeof (row as { plan_id?: string }).plan_id !== "string") {
    return fail("INTERNAL_ERROR", "The installment plan could not be saved.");
  }

  revalidatePath(financePath(parsed.data.tenantSlug));
  return ok(
    { id: (row as { plan_id: string }).plan_id },
    "Installment plan saved.",
  );
}

export const createPaymentCategory = makeCreateCategoryAction("payment");
export const updatePaymentCategory = makeUpdateCategoryAction("payment");
export const archivePaymentCategory = makeArchiveCategoryAction("payment");
export const deletePaymentCategory = makeDeleteCategoryAction("payment");

export async function createFeeStructure(
  _previousState: FinanceActionState,
  formData: FormData,
): Promise<FinanceActionState> {
  const parsed = createFeeStructureSchema.safeParse({
    tenantId: formValue(formData, "tenantId"),
    tenantSlug: formValue(formData, "tenantSlug"),
    feeCategoryId: formValue(formData, "feeCategoryId"),
    name: formValue(formData, "name"),
    amount: formValue(formData, "amount"),
    academicSessionId: formValue(formData, "academicSessionId"),
    academicTermId: formValue(formData, "academicTermId"),
    academicLevelId: formValue(formData, "academicLevelId"),
    departmentId: formValue(formData, "departmentId"),
  });
  if (!parsed.success)
    return validationFailure(parsed.error.flatten().fieldErrors);

  const permission = await authorizeMutation(parsed.data.tenantId);
  if (!permission.ok) return permission;

  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc("create_fee_structure", {
    p_tenant_id: parsed.data.tenantId,
    p_tenant_slug: parsed.data.tenantSlug,
    p_payload: {
      fee_category_id: parsed.data.feeCategoryId,
      name: parsed.data.name,
      amount: parsed.data.amount,
      academic_session_id: parsed.data.academicSessionId,
      academic_term_id: parsed.data.academicTermId,
      academic_level_id: parsed.data.academicLevelId,
      department_id: parsed.data.departmentId,
    },
  });
  if (error)
    return attachDebugDetail(
      mapFinanceRpcError(error.message, {
        category: "fee structure",
        noun: "fee structure",
      }),
      error.message,
    );

  const row = rpcRow(data);
  if (!row)
    return fail("INTERNAL_ERROR", "The fee structure could not be saved.");

  revalidatePath(financePath(parsed.data.tenantSlug));
  return ok({ id: row.id }, "Fee structure created.");
}

export async function updateFeeStructure(
  _previousState: FinanceActionState,
  formData: FormData,
): Promise<FinanceActionState> {
  const parsed = updateFeeStructureSchema.safeParse({
    tenantId: formValue(formData, "tenantId"),
    tenantSlug: formValue(formData, "tenantSlug"),
    id: formValue(formData, "id"),
    expectedUpdatedAt: formValue(formData, "expectedUpdatedAt"),
    feeCategoryId: formValue(formData, "feeCategoryId"),
    name: formValue(formData, "name"),
    amount: formValue(formData, "amount"),
    academicSessionId: formValue(formData, "academicSessionId"),
    academicTermId: formValue(formData, "academicTermId"),
    academicLevelId: formValue(formData, "academicLevelId"),
    departmentId: formValue(formData, "departmentId"),
    confirmation: formValue(formData, "confirmation"),
  });
  if (!parsed.success)
    return validationFailure(parsed.error.flatten().fieldErrors);

  const permission = await authorizeMutation(parsed.data.tenantId);
  if (!permission.ok) return permission;

  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc("update_fee_structure", {
    p_tenant_id: parsed.data.tenantId,
    p_tenant_slug: parsed.data.tenantSlug,
    p_id: parsed.data.id,
    p_expected_updated_at: parsed.data.expectedUpdatedAt,
    p_payload: {
      fee_category_id: parsed.data.feeCategoryId,
      name: parsed.data.name,
      amount: parsed.data.amount,
      academic_session_id: parsed.data.academicSessionId,
      academic_term_id: parsed.data.academicTermId,
      academic_level_id: parsed.data.academicLevelId,
      department_id: parsed.data.departmentId,
    },
  });
  if (error)
    return attachDebugDetail(
      mapFinanceRpcError(error.message, {
        category: "fee structure",
        noun: "fee structure",
      }),
      error.message,
    );

  const row = rpcRow(data);
  if (!row)
    return fail("INTERNAL_ERROR", "The fee structure could not be saved.");

  revalidatePath(financePath(parsed.data.tenantSlug));
  return ok({ id: row.id }, "Fee structure updated.");
}

export async function archiveFeeStructure(
  _previousState: FinanceActionState,
  formData: FormData,
): Promise<FinanceActionState> {
  const parsed = archiveFeeStructureSchema.safeParse({
    tenantId: formValue(formData, "tenantId"),
    tenantSlug: formValue(formData, "tenantSlug"),
    id: formValue(formData, "id"),
    expectedUpdatedAt: formValue(formData, "expectedUpdatedAt"),
    confirmation: formValue(formData, "confirmation"),
  });
  if (!parsed.success)
    return validationFailure(parsed.error.flatten().fieldErrors);

  const permission = await authorizeMutation(parsed.data.tenantId);
  if (!permission.ok) return permission;

  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc("archive_fee_structure", {
    p_tenant_id: parsed.data.tenantId,
    p_tenant_slug: parsed.data.tenantSlug,
    p_id: parsed.data.id,
    p_expected_updated_at: parsed.data.expectedUpdatedAt,
  });
  if (error)
    return attachDebugDetail(
      mapFinanceRpcError(error.message, {
        category: "fee structure",
        noun: "fee structure",
      }),
      error.message,
    );

  const row = rpcRow(data);
  if (!row)
    return fail("INTERNAL_ERROR", "The fee structure could not be archived.");

  revalidatePath(financePath(parsed.data.tenantSlug));
  return ok({ id: row.id }, "Fee structure archived.");
}

export async function deleteFeeStructure(
  _previousState: FinanceActionState,
  formData: FormData,
): Promise<FinanceActionState> {
  const parsed = deleteFeeStructureSchema.safeParse({
    tenantId: formValue(formData, "tenantId"),
    tenantSlug: formValue(formData, "tenantSlug"),
    id: formValue(formData, "id"),
    expectedUpdatedAt: formValue(formData, "expectedUpdatedAt"),
    confirmation: formValue(formData, "confirmation"),
  });
  if (!parsed.success)
    return validationFailure(parsed.error.flatten().fieldErrors);

  const permission = await authorizeMutation(parsed.data.tenantId);
  if (!permission.ok) return permission;

  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc("delete_fee_structure", {
    p_tenant_id: parsed.data.tenantId,
    p_tenant_slug: parsed.data.tenantSlug,
    p_id: parsed.data.id,
    p_expected_updated_at: parsed.data.expectedUpdatedAt,
  });
  if (error)
    return attachDebugDetail(
      mapFinanceRpcError(error.message, {
        category: "fee structure",
        noun: "fee structure",
      }),
      error.message,
    );

  const row = rpcRow(data);
  if (!row)
    return fail("INTERNAL_ERROR", "The fee structure could not be deleted.");

  revalidatePath(financePath(parsed.data.tenantSlug));
  return ok({ id: row.id }, "Fee structure deleted.");
}
