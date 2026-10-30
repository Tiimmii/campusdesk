import "server-only";

import { fail, ok, type ActionResult } from "@/lib/errors/action-result";
import { createServiceRoleSupabaseClient } from "@/lib/supabase/service-role";

// The one Admin API method that lets an admin set another user's
// credentials directly (auth.admin.updateUserById) was previously unused
// anywhere in this codebase - every existing password/email flow only
// ever calls it on the CURRENT session (self-service). This is the new
// surface area that makes admin-direct reset/change possible.

export async function setAccountPassword(
  authUserId: string,
  password: string,
): Promise<ActionResult<true>> {
  const supabase = createServiceRoleSupabaseClient();
  const { error } = await supabase.auth.admin.updateUserById(authUserId, {
    password,
  });

  if (error) {
    return fail(
      "ACCOUNT_MANAGEMENT_PASSWORD_RESET_FAILED",
      "The password could not be set. Try again.",
    );
  }

  return ok(true as const);
}

export async function setAccountEmail(
  authUserId: string,
  email: string,
): Promise<ActionResult<true>> {
  const supabase = createServiceRoleSupabaseClient();
  // email_confirm: true marks the new address as already verified - per
  // the "admin sets it directly, no confirmation" decision, this must not
  // fall back to Supabase's own email-change confirmation flow, which
  // would reintroduce the exact email-delivery dependency this feature
  // exists to route around.
  const { error } = await supabase.auth.admin.updateUserById(authUserId, {
    email,
    email_confirm: true,
  });

  if (error) {
    return fail(
      "ACCOUNT_MANAGEMENT_EMAIL_CHANGE_FAILED",
      error.code === "email_exists"
        ? "That email is already in use by another account."
        : "The email could not be changed. Try again.",
    );
  }

  return ok(true as const);
}

// Student account removal (000075) - the other half of setAccountPassword/
// setAccountEmail's "previously unused Admin API surface" note: no code
// path anywhere in this codebase had ever deleted an auth.users row tied
// to a real domain record before this feature.
export async function deleteAccountAuthUser(
  authUserId: string,
): Promise<ActionResult<true>> {
  const supabase = createServiceRoleSupabaseClient();
  const { error } = await supabase.auth.admin.deleteUser(authUserId);

  if (error) {
    return fail(
      "ACCOUNT_MANAGEMENT_REMOVAL_FAILED",
      "The login could not be deleted. Try again.",
    );
  }

  return ok(true as const);
}
