"use client";

import { PendingButton } from "@/components/ui/pending-button";

type AuthSubmitButtonProps = {
  children: string;
  pendingLabel: "Signing in" | "Sending recovery email" | "Updating password";
};

export function AuthSubmitButton({
  children,
  pendingLabel,
}: AuthSubmitButtonProps) {
  return (
    <PendingButton
      className="h-12 w-full rounded-none text-base font-semibold shadow-none"
      pendingLabel={pendingLabel}
    >
      {children}
    </PendingButton>
  );
}
