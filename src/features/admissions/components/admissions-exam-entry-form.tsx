import Link from "next/link";

import { ThemeToggle } from "@/components/theme-toggle";
import {
  GOOGLE_FONTS_HREF,
  resolveFontStack,
} from "@/features/branding/font-stacks";
import { AdmissionsExamAccessCodeForm } from "@/features/admissions/components/admissions-exam-access-code-form";
import type { PublicAdmissionsExamBranding } from "@/features/admissions/public-admissions-exam-entry-queries";

// Forked from examinations/components/assessment-entry-form.tsx, not
// reused - that component hardcodes an import of startAssessmentSession
// from assessment-session-actions.ts. Also drops the entire
// isAuthenticated/StartAssessmentButton branch: a prospect has no login
// until conversion, so access-code redemption is the ONLY entry path here,
// unlike a student who can either sign in or redeem a code.
export function AdmissionsExamEntryForm({
  tenantId,
  tenantSlug,
  admissionsExamId,
  examTitle,
  durationMinutes,
  branding,
}: {
  tenantId: string;
  tenantSlug: string;
  admissionsExamId: string;
  examTitle: string;
  durationMinutes: number;
  branding: PublicAdmissionsExamBranding;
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
        <div className="space-y-2 text-center">
          <p
            className="text-sm font-semibold uppercase tracking-normal text-primary"
            style={primaryColor ? { color: primaryColor } : undefined}
          >
            Admissions assessment
          </p>
          <h1 className="text-2xl font-semibold tracking-normal">
            {examTitle}
          </h1>
          <p className="text-sm text-muted-foreground">
            Duration: {durationMinutes} minutes. Once you start, the timer runs
            continuously.
          </p>
        </div>

        <div
          className="rounded-lg border bg-card p-5 shadow-sm"
          style={primaryColor ? { borderColor: primaryColor } : undefined}
        >
          <p className="mb-3 text-sm text-muted-foreground">
            Enter the access code and PIN you were given to start this
            assessment.
          </p>
          <AdmissionsExamAccessCodeForm
            knownAdmissionsExamId={admissionsExamId}
            tenantId={tenantId}
            tenantSlug={tenantSlug}
          />
        </div>

        <p className="text-center text-sm">
          <Link
            className="text-muted-foreground underline-offset-4 hover:underline"
            href={`/exam/${tenantSlug}`}
          >
            Wrong assessment? Go back
          </Link>
        </p>
      </main>
    </>
  );
}
