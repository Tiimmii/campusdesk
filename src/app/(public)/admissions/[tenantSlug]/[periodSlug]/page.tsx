import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";

import { resolvePublicAdmissionPeriodPortal } from "@/features/admissions/public-portal-queries";
import { PublicAdmissionsForm } from "@/features/admissions/components/public-admissions-form";
import {
  GOOGLE_FONTS_HREF,
  resolveFontStack,
} from "@/features/branding/font-stacks";
import { ThemeToggle } from "@/components/theme-toggle";

function formatDate(value: string | null) {
  if (!value) return "Not set";
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(
    new Date(value),
  );
}

function PortalSkeleton() {
  return (
    <main className="min-h-dvh bg-background text-foreground">
      <section className="border-b bg-muted/35">
        <div className="mx-auto grid w-full max-w-4xl gap-8 px-6 py-12 sm:px-8 lg:px-10">
          <div className="space-y-4">
            <div className="h-4 w-24 rounded bg-muted" />
            <div className="h-9 w-2/3 rounded bg-muted" />
            <div className="h-4 w-full max-w-2xl rounded bg-muted" />
          </div>
          <div className="h-64 rounded-lg border bg-card p-5 shadow-sm sm:p-6" />
        </div>
      </section>
    </main>
  );
}

async function PublicAdmissionPeriodPortalContent({
  params,
}: {
  params: Promise<{ tenantSlug: string; periodSlug: string }>;
}) {
  await connection();

  const { tenantSlug, periodSlug } = await params;
  const portal = await resolvePublicAdmissionPeriodPortal({
    tenantSlug,
    periodSlug,
  });

  if (!portal.ok) {
    notFound();
  }

  const { tenant, period, requirements } = portal;
  const primaryColor = tenant.branding.primaryColor ?? undefined;
  const fontStack = resolveFontStack(tenant.branding.fontFamily);

  return (
    <>
      {fontStack ? <link href={GOOGLE_FONTS_HREF} rel="stylesheet" /> : null}
      <main
        className="min-h-dvh bg-background text-foreground"
        style={fontStack ? { fontFamily: fontStack } : undefined}
      >
        <div className="fixed right-4 top-4 z-10">
          <ThemeToggle />
        </div>
        <section
          className="border-b bg-muted/35"
          style={primaryColor ? { borderColor: primaryColor } : undefined}
        >
          <div className="mx-auto grid w-full max-w-4xl gap-8 px-6 py-12 sm:px-8 lg:px-10">
            <div className="space-y-4">
              {tenant.branding.logoUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  alt=""
                  className="h-10 w-auto object-contain"
                  src={tenant.branding.logoUrl}
                />
              ) : null}
              {/* text-primary is a harmless fallback, not the real
                  mechanism: this page renders outside TenantShell's DOM
                  subtree (public, unauthenticated route), so --primary's
                  :root cascade never reaches it - the inline style is what
                  actually applies the tenant's color. Same reasoning as
                  s12-3's investigated Review Finding on the exam entry
                  pages; keeping both here for the same fallback-to-default
                  CampusDesk-teal behavior when a tenant has no primaryColor
                  configured. */}
              <p
                className="text-sm font-semibold tracking-normal text-primary"
                style={primaryColor ? { color: primaryColor } : undefined}
              >
                Admissions
              </p>
              <h1 className="text-3xl font-semibold tracking-normal sm:text-4xl">
                Apply to {tenant.displayName}
              </h1>
              <div className="rounded-lg border bg-background/80 p-4 text-sm">
                <p className="font-semibold">{period.title}</p>
                <p className="mt-1 text-muted-foreground">
                  Application window: {formatDate(period.opensAt)} –{" "}
                  {formatDate(period.closesAt)}
                </p>
                <p className="mt-1 text-foreground underline decoration-primary/40">
                  Current accepting state: accepting applications.
                </p>
              </div>
              <p className="max-w-2xl leading-7 text-muted-foreground">
                Fill in your details below. Submitting this application does not
                create a school account or give you access to any school system
                — an admissions team member will follow up separately.
              </p>
            </div>

            <div className="rounded-lg border bg-card p-5 shadow-sm sm:p-6">
              <PublicAdmissionsForm
                requirements={requirements}
                submissionPath={`/api/public-admissions/${tenant.slug}/${period.slug}`}
                tenant={tenant}
              />
            </div>

            <Link
              className="inline-flex rounded-md text-sm font-medium text-foreground underline decoration-primary/40 underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
              href="/"
            >
              Back to CampusDesk
            </Link>
          </div>
        </section>
      </main>
    </>
  );
}

export default function PublicAdmissionPeriodPortalPage({
  params,
}: {
  params: Promise<{ tenantSlug: string; periodSlug: string }>;
}) {
  return (
    <Suspense fallback={<PortalSkeleton />}>
      <PublicAdmissionPeriodPortalContent params={params} />
    </Suspense>
  );
}
