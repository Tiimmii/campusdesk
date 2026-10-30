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
      className="w-full bg-[#115E59] text-white shadow-sm transition-transform hover:-translate-y-0.5 hover:bg-[#0F4F4B] focus-visible:ring-[#115E59] disabled:hover:translate-y-0 dark:bg-[#D97706] dark:hover:bg-[#B45309]"
      pendingLabel={pendingLabel}
    >
      {children}
    </PendingButton>
  );
}
