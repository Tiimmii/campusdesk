import { Suspense } from "react";
import { connection } from "next/server";

import { updatePasswordAction } from "@/features/auth/actions";
import { completeInitialAdminInvitationAction } from "@/features/auth/invitation-actions";
import { AuthFeedback } from "@/features/auth/components/auth-feedback";
import { AuthShell } from "@/features/auth/components/auth-shell";
import { AuthSubmitButton } from "@/features/auth/components/auth-submit-button";
import { createServerSupabaseClient } from "@/lib/supabase/server";

type PageProps = {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
};

function firstParam(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value;
}

// Live feedback: an existing Platform Super Admin invited as school staff at a
// second tenant reset their password, then landed back on their existing
// dashboard with the new membership never activated. This used to check
// user_profiles.status = 'invited' - a GLOBAL, whole-profile flag that is
// already false for anyone who has an active membership anywhere, even
// when they also hold a genuinely pending invited membership at another
// tenant (exactly what the multi-tenant switcher supports). Checking for a
// pending invited MEMBERSHIP directly, rather than the profile's own
// status, is what actually determines whether there's something to
// activate - matches the corresponding RPC-level fix (000133).
//
// Second live feedback round: querying `memberships` directly here (the
// 000133 fix above) silently broke every FIRST-TIME invitee instead - the
// far more common case. memberships' self-select RLS policy is gated on
// current_user_profile_id(), which itself requires user_profiles.status =
// 'active'. For anyone still status = 'invited', that resolves to null,
// RLS hides their own membership row from themselves, this returned false,
// and the page silently rendered ordinary password recovery instead of
// activation - password updates, sign-in succeeds, membership never
// activates, no error anywhere. Fixed (000134) by calling a security
// definer RPC that resolves purely from auth.uid(), the same pattern
// activate_initial_admin_membership() itself already uses, instead of
// going through the profile-status-gated RLS path at all.
async function hasPendingInvitedMembership(): Promise<boolean> {
  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc("has_pending_invited_membership");

  return !error && data === true;
}

function PasswordFields() {
  return (
    <>
      <div className="space-y-2">
        <label htmlFor="password" className="text-sm font-medium">
          New password
        </label>
        <input
          id="password"
          name="password"
          type="password"
          autoComplete="new-password"
          minLength={8}
          required
          className="h-11 w-full rounded-md border border-input bg-background px-3 text-sm outline-none transition-colors focus-visible:ring-1 focus-visible:ring-ring"
        />
      </div>
      <div className="space-y-2">
        <label htmlFor="confirmPassword" className="text-sm font-medium">
          Confirm password
        </label>
        <input
          id="confirmPassword"
          name="confirmPassword"
          type="password"
          autoComplete="new-password"
          minLength={8}
          required
          className="h-11 w-full rounded-md border border-input bg-background px-3 text-sm outline-none transition-colors focus-visible:ring-1 focus-visible:ring-ring"
        />
      </div>
    </>
  );
}

async function UpdatePasswordForm({ searchParams }: PageProps) {
  await connection();

  const params = (await searchParams) ?? {};
  const error = firstParam(params.error);
  const invited = await hasPendingInvitedMembership();

  if (invited) {
    return (
      <AuthShell
        description="Choose a password to activate your account."
        eyebrow="Account setup"
        title="Activate your account"
      >
        <div className="space-y-4">
          {error ? (
            <AuthFeedback tone="error">
              We could not activate your account. Check the fields and try
              again.
            </AuthFeedback>
          ) : null}

          <form
            action={completeInitialAdminInvitationAction}
            className="space-y-4"
          >
            <PasswordFields />
            <AuthSubmitButton pendingLabel="Updating password">
              Activate account
            </AuthSubmitButton>
          </form>
        </div>
      </AuthShell>
    );
  }

  return (
    <AuthShell
      description="Choose a new password after opening a valid recovery link."
      eyebrow="Account recovery"
      title="Update password"
    >
      <div className="space-y-4">
        {error ? (
          <AuthFeedback tone="error">
            We could not update the password. Check the fields and try again.
          </AuthFeedback>
        ) : null}

        <form action={updatePasswordAction} className="space-y-4">
          <PasswordFields />
          <AuthSubmitButton pendingLabel="Updating password">
            Update password
          </AuthSubmitButton>
        </form>
      </div>
    </AuthShell>
  );
}

export default function UpdatePasswordPage({ searchParams }: PageProps) {
  return (
    <Suspense>
      <UpdatePasswordForm searchParams={searchParams} />
    </Suspense>
  );
}
