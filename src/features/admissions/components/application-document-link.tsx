"use client";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { getApplicationDocumentUrl } from "@/features/admissions/application-review-actions";
export function ApplicationDocumentLink({
  tenantId,
  prospectId,
  admissionPeriodId,
  answerId,
}: {
  tenantId: string;
  prospectId: string;
  admissionPeriodId: string;
  answerId: string;
}) {
  const [pending, setPending] = useState(false);
  return (
    <Button
      type="button"
      size="sm"
      variant="outline"
      disabled={pending}
      onClick={async () => {
        const documentWindow = window.open("", "_blank");
        setPending(true);
        const result = await getApplicationDocumentUrl({
          tenantId,
          prospectId,
          admissionPeriodId,
          answerId,
        });
        setPending(false);
        if (!result.ok) {
          documentWindow?.close();
          toast.error(result.error.message);
          return;
        }
        if (documentWindow) {
          documentWindow.opener = null;
          documentWindow.location.href = result.data.url;
        } else {
          toast.error("Allow pop-ups to open this document.");
        }
      }}
    >
      {pending ? "Opening…" : "Open document"}
    </Button>
  );
}
