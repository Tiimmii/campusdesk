"use client";

import { useActionState, useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { PendingButton } from "@/components/ui/pending-button";
import { initialPlatformTeamActionState } from "@/features/platform-team/platform-team-action-states";
import { invitePlatformTeamMember } from "@/features/platform-team/platform-team-actions";

export function InvitePlatformTeamMemberForm() {
  const [state, formAction] = useActionState(
    invitePlatformTeamMember,
    initialPlatformTeamActionState,
  );
  const router = useRouter();
  const formRef = useRef<HTMLFormElement>(null);
  const previousStateRef = useRef(state);

  useEffect(() => {
    if (state === previousStateRef.current) return;
    previousStateRef.current = state;

    if (state.ok) {
      toast.success(state.message ?? "Platform team invitation sent.");
      formRef.current?.reset();
      router.refresh();
    } else if (!state.error.fieldErrors) {
      toast.error(state.error.message);
    }
  }, [state, router]);

  const fieldErrors = state.ok === false ? state.error.fieldErrors : undefined;

  return (
    <form
      action={formAction}
      className="space-y-4 rounded-lg border p-4"
      ref={formRef}
    >
      <div className="space-y-1">
        <h3 className="text-sm font-semibold">Invite an Platform team member</h3>
        <p className="text-sm text-muted-foreground">
          Sends an Platform Super Admin invitation to this email.
        </p>
      </div>

      <div className="space-y-2">
        <label className="text-sm font-medium" htmlFor="platform-invite-email">
          Email
        </label>
        <input
          className="h-11 w-full rounded-md border border-input bg-background px-3 text-sm outline-none transition-colors focus-visible:ring-1 focus-visible:ring-ring"
          id="platform-invite-email"
          name="email"
          required
          type="email"
        />
        {fieldErrors?.email ? (
          <p className="text-sm text-destructive">{fieldErrors.email[0]}</p>
        ) : null}
      </div>

      <div className="space-y-2">
        <label
          className="text-sm font-medium"
          htmlFor="platform-invite-display-name"
        >
          Display name
        </label>
        <input
          className="h-11 w-full rounded-md border border-input bg-background px-3 text-sm outline-none transition-colors focus-visible:ring-1 focus-visible:ring-ring"
          id="platform-invite-display-name"
          maxLength={120}
          name="displayName"
          required
          type="text"
        />
        {fieldErrors?.displayName ? (
          <p className="text-sm text-destructive">
            {fieldErrors.displayName[0]}
          </p>
        ) : null}
      </div>

      <PendingButton pendingLabel="Sending invitation" type="submit">
        Send invitation
      </PendingButton>
    </form>
  );
}
