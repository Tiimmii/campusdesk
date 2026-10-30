"use client";

import * as React from "react";
import Link from "next/link";
import { MoreVerticalIcon } from "lucide-react";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Button } from "@/components/ui/button";

export type AdminRowAction = {
  label: string;
  href?: string;
  available?: boolean;
  disabledReason?: string;
  element?: React.ReactNode;
};

function AdminRowActions({
  actions,
  label = "Row actions",
}: {
  actions: AdminRowAction[];
  label?: string;
}) {
  const visibleActions = actions.filter((action) => action.available !== false);

  if (visibleActions.length === 0) {
    return (
      <span className="text-sm text-muted-foreground">
        No available actions
      </span>
    );
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          aria-label={label}
          className="h-8 w-8"
          size="icon"
          variant="outline"
        >
          <MoreVerticalIcon aria-hidden="true" className="size-4" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {visibleActions.map((action, index) => (
          <RowActionItem action={action} key={`${action.label}-${index}`} />
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function RowActionItem({ action }: { action: AdminRowAction }) {
  const disabledReasonId = React.useId();
  const disabled = Boolean(action.disabledReason);

  if (disabled) {
    return (
      <div className="p-1" role="none">
        <DropdownMenuItem
          aria-describedby={disabledReasonId}
          aria-disabled="true"
          disabled
        >
          {action.label}
        </DropdownMenuItem>
        <p
          className="disabled-reason px-2 pt-1 text-xs leading-5 text-muted-foreground"
          id={disabledReasonId}
        >
          {action.disabledReason}
        </p>
      </div>
    );
  }

  if (isDropdownMenuItemElement(action.element)) {
    return action.element;
  }

  if (React.isValidElement(action.element)) {
    if (action.element.type === React.Fragment) {
      return <DropdownMenuItem>{action.element}</DropdownMenuItem>;
    }

    return <DropdownMenuItem asChild>{action.element}</DropdownMenuItem>;
  }

  if (action.element) {
    return <DropdownMenuItem>{action.element}</DropdownMenuItem>;
  }

  if (action.href) {
    return (
      <DropdownMenuItem asChild>
        <Link href={action.href}>{action.label}</Link>
      </DropdownMenuItem>
    );
  }

  return <DropdownMenuItem>{action.label}</DropdownMenuItem>;
}

function isDropdownMenuItemElement(
  element: React.ReactNode,
): element is React.ReactElement<
  React.ComponentProps<typeof DropdownMenuItem>,
  typeof DropdownMenuItem
> {
  return React.isValidElement(element) && element.type === DropdownMenuItem;
}

export { AdminRowActions };
