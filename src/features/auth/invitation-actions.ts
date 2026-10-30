"use server";

import { redirect } from "next/navigation";

import { recordAuthAuditEvent } from "@/lib/audit/auth-events";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { passwordUpdateSchema } from "@/features/auth/schemas";
import { decideActivationOutcome } from "@/features/auth/invitation-completion-policy.mjs";

type ActivationRow = {
  outcome: string;
  tenant_id: string | null;
  tenant_slug: string | null;
  membership_id: string | null;
  profile_id: string | null;
};

function firstRow(data: unknown): ActivationRow | null {
  const row = Array.isArray(data) ? data[0] : data;
  return row ? (row as ActivationRow) : null;
}

function formString(formData: FormData, key: string) {
  const value = formData.get(key);
  return typeof value === "string" ? value : "";
}

// Separate from updatePasswordAction in actions.ts by design: this action
// only ever runs from the invited branch of /update-password (the page
// decides which form to render), so ordinary password recovery never
// executes any line of this file.
export async function completeInitialAdminInvitationAction(
  formData: FormData,
): Promise<void> {
  const parsed = passwordUpdateSchema.safeParse({
    password: formString(formData, "password"),
    confirmPassword: formString(formData, "confirmPassword"),
  });

  if (!parsed.success) {
    redirect("/update-password?error=invalid");
  }

  const supabase = await createServerSupabaseClient();
  const { data: userData, error: updateError } = await supabase.auth.updateUser(
    { password: parsed.data.password },
  );

  if (updateError) {
    redirect("/update-password?error=failed");
  }

  const { data, error } = await supabase.rpc(
    "activate_initial_admin_membership",
  );
  const row = firstRow(data);

  const decision = decideActivationOutcome({ rpcError: error, row });

  if (decision.kind === "failed") {
    // The password mutation above already succeeded and cannot be undone.
    // A normal failure-outcome audit row is sufficient here - no new
    // audit-pending/proof state, per the S2.4 investigation's guidance.
    // The specific RPC outcome/error is included so operators can tell
    // "suspended tenant" from "just retry" in the audit trail.
    await recordAuthAuditEvent({
      action: "auth.invitation.activation_failed",
      outcome: "failure",
      actorAuthUserId: userData.user?.id,
      data: decision.auditData,
    });
  }

  redirect(decision.redirectTo);
}
