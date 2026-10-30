"use client";

import { useActionState, useEffect } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { PendingButton } from "@/components/ui/pending-button";
import { ThemeToggle } from "@/components/theme-toggle";
import {
  GOOGLE_FONTS_HREF,
  resolveFontStack,
} from "@/features/branding/font-stacks";
import {
  startAssessmentSession,
  type AssessmentEntryActionState,
} from "@/features/examinations/assessment-session-actions";
import { AccessCodeForm } from "@/features/examinations/components/access-code-form";
import type { PublicExaminationsBranding } from "@/features/examinations/public-assessment-entry-queries";

const initialState: AssessmentEntryActionState = {
  ok: false,
  error: { code: "IDLE", message: "" },
};

function StartAssessmentButton({
  tenantId,
  tenantSlug,
  assessmentId,
}: {
  tenantId: string;
  tenantSlug: string;
  assessmentId: string;
}) {
  const router = useRouter();
  const [state, formAction] = useActionState(
    startAssessmentSession,
    initialState,
  );

  useEffect(() => {
    if (state.ok) {
      router.refresh();
    } else if (state.error.code !== "IDLE") {
      toast.error(state.error.message);
    }
  }, [router, state]);

  return (
    <form action={formAction}>
      <input name="tenantId" type="hidden" value={tenantId} />
      <input name="tenantSlug" type="hidden" value={tenantSlug} />
      <input name="assessmentId" type="hidden" value={assessmentId} />
      <PendingButton pendingLabel="Starting…">Start assessment</PendingButton>
    </form>
  );
}

export function AssessmentEntryForm({
  tenantId,
  tenantSlug,
  assessmentId,
  assessmentTitle,
  durationMinutes,
  isAuthenticated,
  branding,
}: {
  tenantId: string;
  tenantSlug: string;
  assessmentId: string;
  assessmentTitle: string;
  durationMinutes: number;
  isAuthenticated: boolean;
  branding: PublicExaminationsBranding;
}) {
  const fontStack = resolveFontStack(branding.fontFamily);
  const primaryColor = branding.primaryColor ?? undefined;

  return (
    <>
      {fontStack ? <link href={GOOGLE_FONTS_HREF} rel="stylesheet" /> : null}
      <div className="fixed right-4 top-4 z-10">
        <ThemeToggle />
      </div>
      <main
        className="mx-auto flex min-h-dvh w-full max-w-xl flex-col justify-center gap-6 px-6 py-16"
        style={fontStack ? { fontFamily: fontStack } : undefined}
      >
        {branding.logoUrl ? (
          <div className="flex justify-center">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              alt=""
              className="h-12 w-auto object-contain"
              src={branding.logoUrl}
            />
          </div>
        ) : null}
        <Link
          className="text-sm text-muted-foreground hover:text-foreground"
          href={`/exam/${tenantSlug}`}
        >
          ← Back to assessment login
        </Link>
        <div className="space-y-2 text-center">
          <p
            className="text-sm font-semibold uppercase tracking-normal text-primary"
            style={primaryColor ? { color: primaryColor } : undefined}
          >
            Examinations
          </p>
          <h1 className="text-2xl font-semibold tracking-normal">
            {assessmentTitle}
          </h1>
          <p className="text-sm text-muted-foreground">
            Duration: {durationMinutes} minutes. Once you start, the timer runs
            continuously.
          </p>
        </div>

        <div
          className="space-y-4 rounded-lg border bg-card p-5 shadow-sm"
          style={primaryColor ? { borderColor: primaryColor } : undefined}
        >
          {isAuthenticated ? (
            <StartAssessmentButton
              assessmentId={assessmentId}
              tenantId={tenantId}
              tenantSlug={tenantSlug}
            />
          ) : (
            <div className="space-y-3 text-center">
              <p className="text-sm text-muted-foreground">
                Sign in as a student to start this assessment.
              </p>
              <Button asChild variant="outline">
                <a
                  href={`/sign-in?redirect=/exam/${tenantSlug}/${assessmentId}`}
                >
                  Sign in
                </a>
              </Button>
            </div>
          )}
        </div>

        <div className="flex items-center gap-3 text-xs text-muted-foreground">
          <div className="h-px flex-1 bg-border" />
          or
          <div className="h-px flex-1 bg-border" />
        </div>

        <div
          className="rounded-lg border bg-card p-5 shadow-sm"
          style={primaryColor ? { borderColor: primaryColor } : undefined}
        >
          <AccessCodeForm
            knownAssessmentId={assessmentId}
            tenantId={tenantId}
            tenantSlug={tenantSlug}
          />
        </div>
      </main>
    </>
  );
}
