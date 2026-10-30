"use client";

import * as React from "react";
import { useFormStatus } from "react-dom";

import { Button, type ButtonProps } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";

type PendingButtonProps = ButtonProps & {
  pendingLabel: string;
};

function PendingButton({
  children,
  disabled,
  pendingLabel,
  ...props
}: PendingButtonProps) {
  const { pending } = useFormStatus();
  const isDisabled = Boolean(pending || disabled);

  return (
    <Button
      aria-disabled={isDisabled}
      disabled={isDisabled}
      type="submit"
      {...props}
    >
      {pending ? <Spinner aria-hidden="true" label={pendingLabel} /> : null}
      <span aria-live="polite">{pending ? pendingLabel : children}</span>
    </Button>
  );
}

export { PendingButton };
