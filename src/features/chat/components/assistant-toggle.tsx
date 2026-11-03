"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";

import { Switch } from "@/components/ui/switch";
import { setSchoolAssistantEnabled } from "@/features/chat/settings-actions";

const AssistantToggle = ({
  tenantSlug,
  enabled,
  lockedByPlatform,
}: {
  tenantSlug: string;
  enabled: boolean;
  lockedByPlatform: boolean;
}) => {
  const [on, setOn] = useState(enabled);
  const [pending, startTransition] = useTransition();

  const change = (next: boolean) => {
    setOn(next);
    startTransition(async () => {
      const result = await setSchoolAssistantEnabled(tenantSlug, next);
      if (!result.ok) {
        setOn(!next);
        toast.error(result.error.message);
        return;
      }
      toast.success(
        next ? "The assistant is on for your school." : "The assistant is off.",
      );
    });
  };

  return (
    <div className="flex items-start justify-between gap-6 border p-4">
      <div className="space-y-1">
        <label htmlFor="assistant-switch" className="text-sm font-semibold">
          Assistant for your school
        </label>
        <p className="text-sm text-muted-foreground">
          {lockedByPlatform
            ? "The assistant is paused for every school by the platform."
            : on
              ? "On. Staff, students and parents can open it from the top bar."
              : "Off. Nobody at your school sees the assistant."}
        </p>
      </div>
      <Switch
        id="assistant-switch"
        checked={on && !lockedByPlatform}
        disabled={pending || lockedByPlatform}
        onCheckedChange={change}
      />
    </div>
  );
};

export default AssistantToggle;
