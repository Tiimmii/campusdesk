import { Suspense } from "react";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { connection } from "next/server";

import { Button } from "@/components/ui/button";
import { ThemeToggle } from "@/components/theme-toggle";
import { getCurrentUser } from "@/lib/auth/current-user";
import {
  GOOGLE_FONTS_HREF,
  resolveFontStack,
} from "@/features/branding/font-stacks";
import {
  resolvePublicExamLanding,
  type PublicExaminationsBranding,
  type PublicOpenAssessmentSummary,
} from "@/features/examinations/public-assessment-entry-queries";
import {
  listStudentOpenAssessments,
  type StudentOpenAssessment,
} from "@/features/examinations/assessment-session-actions";
import { ExamLandingAccessTabs } from "@/features/examinations/components/exam-landing-access-tabs";

function LandingSkeleton() {
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-xl flex-col justify-center gap-4 px-6 py-16">
      <div className="h-6 w-2/3 animate-pulse rounded bg-muted" />
      <div className="h-40 animate-pulse rounded-lg bg-muted" />
    </main>
  );
}

function formatWindow(opensAt: string, closesAt: string) {
  const formatter = new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  });
  return `${formatter.format(new Date(opensAt))} – ${formatter.format(new Date(closesAt))}`;
}

// Shared by both the unauthenticated and authenticated views - Google
// Fonts link + fontStack (mirrors the public admissions portal's exact
// pattern), plus the school logo, if configured. The "school-branding"
// storage bucket has no anon RLS policy, so branding.logoUrl is always a
// pre-signed URL (resolved service-role, see
// public-assessment-entry-queries.ts) - never rendered as a raw storage
// path.
function ExamPageShell({
  branding,
  children,
}: {
  branding: PublicExaminationsBranding;
  children: React.ReactNode;
}) {
  const fontStack = resolveFontStack(branding.fontFamily);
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
        {children}
      </main>
    </>
  );
}

// Purely informational - orientation only, no interaction required. Exists
// so a student/invigilator on a shared lab computer can visually confirm
// "yes, exams are open today" without it gating or being a prerequisite to
// the access-code box above it, which resolves its own assessment from the
// code regardless of whether anything here was ever looked at.
function OpenExamsList({
  openAssessments,
}: {
  openAssessments: PublicOpenAssessmentSummary[];
}) {
  if (openAssessments.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        No assessments are currently open at this school.
      </p>
    );
  }

  return (
    <ul className="space-y-2 text-sm">
      {openAssessments.map((assessment) => (
        <li className="rounded-md border bg-card p-3" key={assessment.id}>
          <p className="font-medium">{assessment.title}</p>
          <p className="text-xs text-muted-foreground">
            {formatWindow(
              assessment.scheduledOpensAt,
              assessment.scheduledClosesAt,
            )}{" "}
            · {assessment.durationMinutes} min
          </p>
        </li>
      ))}
    </ul>
  );
}

function UnauthenticatedLanding({
  tenantId,
  tenantSlug,
  openAssessments,
  branding,
  admissionsModuleActive,
}: {
  tenantId: string;
  tenantSlug: string;
  openAssessments: PublicOpenAssessmentSummary[];
  branding: PublicExaminationsBranding;
  admissionsModuleActive: boolean;
}) {
  const primaryColor = branding.primaryColor ?? undefined;
  return (
    <ExamPageShell branding={branding}>
      <div className="space-y-2 text-center">
        <p
          className="text-sm font-semibold uppercase tracking-normal text-primary"
          style={primaryColor ? { color: primaryColor } : undefined}
        >
          Examinations
        </p>
        <h1 className="text-2xl font-semibold tracking-normal">
          Enter your assessment
        </h1>
        <p className="text-sm text-muted-foreground">
          Type the access code and PIN you were given. You don&apos;t need to
          know which assessment it&apos;s for - we&apos;ll work that out.
        </p>
      </div>

      <div
        className="rounded-lg border bg-card p-5 shadow-sm"
        style={primaryColor ? { borderColor: primaryColor } : undefined}
      >
        <ExamLandingAccessTabs
          admissionsModuleActive={admissionsModuleActive}
          tenantId={tenantId}
          tenantSlug={tenantSlug}
        />
      </div>

      <div className="flex items-center gap-3 text-xs text-muted-foreground">
        <div className="h-px flex-1 bg-border" />
        or
        <div className="h-px flex-1 bg-border" />
      </div>

      <div className="space-y-3 rounded-lg border bg-card p-5 text-center shadow-sm">
        <p className="text-sm text-muted-foreground">
          Have a login account? Sign in instead.
        </p>
        <Button asChild variant="outline">
          <a href={`/sign-in?redirect=/exam/${tenantSlug}`}>Sign in</a>
        </Button>
      </div>

      <div className="space-y-3">
        <p className="text-xs font-semibold uppercase tracking-normal text-muted-foreground">
          Today&apos;s assessments
        </p>
        <OpenExamsList openAssessments={openAssessments} />
      </div>
    </ExamPageShell>
  );
}

function AuthenticatedLanding({
  tenantSlug,
  personalAssessments,
  openAssessments,
  branding,
}: {
  tenantSlug: string;
  personalAssessments: StudentOpenAssessment[];
  openAssessments: PublicOpenAssessmentSummary[];
  branding: PublicExaminationsBranding;
}) {
  const primaryColor = branding.primaryColor ?? undefined;
  return (
    <ExamPageShell branding={branding}>
      <div className="space-y-2 text-center">
        <p
          className="text-sm font-semibold uppercase tracking-normal text-primary"
          style={primaryColor ? { color: primaryColor } : undefined}
        >
          Examinations
        </p>
        <h1 className="text-2xl font-semibold tracking-normal">
          Your assessments
        </h1>
      </div>

      <div
        className="space-y-3 rounded-lg border bg-card p-5 shadow-sm"
        style={primaryColor ? { borderColor: primaryColor } : undefined}
      >
        {personalAssessments.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No assessments are currently open for you.
          </p>
        ) : (
          <ul className="space-y-2 text-sm">
            {personalAssessments.map((assessment) => (
              <li
                className="flex items-center justify-between gap-3 rounded-md border bg-muted/30 p-3"
                key={assessment.id}
              >
                <div>
                  <p className="font-medium">{assessment.title}</p>
                  <p className="text-xs text-muted-foreground">
                    {assessment.durationMinutes} min
                  </p>
                </div>
                <Button asChild size="sm">
                  <Link href={`/exam/${tenantSlug}/${assessment.id}`}>
                    Open
                  </Link>
                </Button>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="space-y-3">
        <p className="text-xs font-semibold uppercase tracking-normal text-muted-foreground">
          Today&apos;s assessments at this school
        </p>
        <OpenExamsList openAssessments={openAssessments} />
      </div>
    </ExamPageShell>
  );
}

async function ExamLandingContent({
  params,
}: {
  params: Promise<{ tenantSlug: string }>;
}) {
  await connection();
  const { tenantSlug } = await params;

  const landing = await resolvePublicExamLanding(tenantSlug);
  // Same one-generic-404 reasoning as the per-assessment entry page - see
  // its own comment for why every unreachable-tenant reason collapses here.
  if (!landing) {
    notFound();
  }

  const currentUser = await getCurrentUser();

  if (currentUser.status === "authenticated") {
    const result = await listStudentOpenAssessments(
      landing.tenantId,
      landing.tenantSlug,
    );
    const personalAssessments = result.ok ? result.data.assessments : [];

    // Exactly one open, eligible assessment - skip the picker entirely and
    // go straight to it (the existing per-assessment page already has the
    // authenticated "Start assessment" button waiting there).
    if (personalAssessments.length === 1) {
      redirect(`/exam/${tenantSlug}/${personalAssessments[0].id}`);
    }

    return (
      <AuthenticatedLanding
        branding={landing.branding}
        openAssessments={landing.openAssessments}
        personalAssessments={personalAssessments}
        tenantSlug={tenantSlug}
      />
    );
  }

  return (
    <UnauthenticatedLanding
      admissionsModuleActive={landing.admissionsModuleActive}
      branding={landing.branding}
      openAssessments={landing.openAssessments}
      tenantId={landing.tenantId}
      tenantSlug={tenantSlug}
    />
  );
}

export default function ExamLandingPage({
  params,
}: {
  params: Promise<{ tenantSlug: string }>;
}) {
  return (
    <Suspense fallback={<LandingSkeleton />}>
      <ExamLandingContent params={params} />
    </Suspense>
  );
}
