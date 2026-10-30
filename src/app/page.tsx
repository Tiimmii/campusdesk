import Link from "next/link";

import { Button } from "@/components/ui/button";

const heroMetrics = [
  { label: "School controls", value: "Ready" },
  { label: "Audit trail", value: "Active" },
  { label: "Module rollout", value: "Staged" },
];

const valueProps = [
  {
    title: "Governance before growth",
    body: "Platform reviews access, provisions schools, controls modules, and keeps status changes auditable before domain teams start daily operations.",
  },
  {
    title: "Built for school operators",
    body: "Principals, administrators, ICT teams, and owners get a clear operating model without asking staff to understand technical plumbing.",
  },
  {
    title: "A calm path to adoption",
    body: "Schools can start with the foundation, then activate records, admissions, finance, examinations, dashboards, and reporting as they mature.",
  },
];

const platformPillars = [
  "Multi-school workspaces",
  "Platform access request review",
  "School provisioning workflow",
  "Module activation controls",
  "Role and permission foundation",
  "Audit-ready platform actions",
];

const productSignals = [
  ["Access requests", "Reviewed by Platform", "92%"],
  ["School setup", "Provisioned with modules", "6"],
  ["Module state", "Activation controlled", "Active"],
  ["Suspension guard", "Server-side status checks", "On"],
];

const v1Modules = [
  {
    title: "Student records",
    status: "V1 capability",
    body: "Profiles, enrollment, guardians, classes, and academic records can attach to the school and permission model.",
  },
  {
    title: "Admissions pipeline",
    status: "V1 capability",
    body: "Public applications, eligibility review, decisions, and conversion can build on the existing request and audit foundations.",
  },
  {
    title: "Finance tracking",
    status: "V1 capability",
    body: "Fees, balances, payments, receipts, and reporting can inherit school scope, user roles, and future provider references.",
  },
  {
    title: "Examination engine",
    status: "V1 capability",
    body: "CBT, school exams, grading, publishing, and result workflows can use module activation and authorization boundaries.",
  },
  {
    title: "Audit foundation",
    status: "Foundation active",
    body: "Platform and school actions can keep actor, target, previous values, new values, outcome, and metadata visible.",
  },
  {
    title: "Role and permission controls",
    status: "Foundation active",
    body: "Memberships and role templates create a server-side permission spine for every future operational module.",
  },
];

const pricingPreview = [
  {
    name: "Foundation rollout",
    fit: "Single-school setup",
    summary:
      "Start with school onboarding, access control, module visibility, and readiness for core school operations.",
    highlights: ["School foundation", "Platform review", "Module staging"],
  },
  {
    name: "Operations rollout",
    fit: "Growing administration teams",
    summary:
      "Add school operations progressively across records, admissions, finance, examinations, reporting, and audit review.",
    highlights: ["Domain modules", "Role-aware access", "Audit visibility"],
  },
  {
    name: "Network rollout",
    fit: "Groups and multi-campus owners",
    summary:
      "Coordinate several school workspaces with consistent controls, safer module rollout, and operational oversight.",
    highlights: [
      "Multi-school oversight",
      "Repeatable controls",
      "Expansion planning",
    ],
  },
];

const comingSoon = [
  "Hostel",
  "Transport",
  "Meal ticketing",
  "Library",
  "LMS",
  "AI assistant",
  "Advanced analytics",
  "Timetable generation",
  "SMS integration",
];

const trustSignals = [
  "No public sign-up shortcut",
  "No school is created from the landing page",
  "No live school data in previews",
  "No records, finance, admissions, or exams workflow enabled here",
];

function RequestAccessButton({
  children = "Request access",
  variant = "solid",
}: {
  children?: string;
  variant?: "solid" | "light";
}) {
  return (
    <Button
      asChild
      className={
        variant === "solid"
          ? "bg-[#115E59] text-white shadow-sm transition-transform hover:-translate-y-0.5 hover:bg-[#0F4F4B] focus-visible:ring-[#115E59] dark:bg-[#D97706] dark:hover:bg-[#B45309]"
          : "bg-white text-[#115E59] shadow-sm transition-transform hover:-translate-y-0.5 hover:bg-white/90 focus-visible:ring-white dark:text-[#7C2D12]"
      }
      size="lg"
    >
      <Link href="/request-access">{children}</Link>
    </Button>
  );
}

export default function Home() {
  return (
    <main className="landing-page-v2 min-h-screen overflow-x-hidden bg-background text-foreground motion-safe:scroll-smooth">
      <section className="relative border-b bg-background">
        <div className="absolute inset-x-0 top-0 h-24 border-b bg-muted/30" />
        <div className="relative mx-auto flex min-h-screen w-full max-w-7xl flex-col px-6 py-6 sm:px-8 lg:px-10">
          <nav
            aria-label="Primary"
            className="flex flex-wrap items-center justify-between gap-4"
          >
            <Link
              href="/"
              className="inline-flex items-center gap-3 rounded-md text-sm font-semibold outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring"
            >
              <span className="flex size-9 items-center justify-center rounded-md bg-[#115E59] text-sm font-bold text-white shadow-sm">
                AS
              </span>
              <span>CampusDesk</span>
            </Link>
            <div className="flex flex-wrap items-center gap-1 text-sm text-muted-foreground">
              <Link
                className="rounded-md px-3 py-2 outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                href="#modules"
              >
                Modules
              </Link>
              <Link
                className="rounded-md px-3 py-2 outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                href="#pricing"
              >
                Pricing
              </Link>
              <Link
                className="rounded-md px-3 py-2 outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                href="#trust"
              >
                Trust
              </Link>
            </div>
          </nav>

          <div className="grid flex-1 items-center gap-10 py-12 lg:grid-cols-[0.92fr_1.08fr] lg:py-16">
            <div className="t-stagger is-shown max-w-3xl space-y-7">
              <p className="t-stagger-line t-stagger-line--1 inline-flex w-fit rounded-md border border-[#115E59]/20 bg-[#115E59]/10 px-3 py-1 text-sm font-medium text-[#115E59] dark:border-[#D97706]/30 dark:bg-[#D97706]/15 dark:text-[#FBBF24]">
                Premium SaaS marketing experience for a multi-school educational
                operations platform
              </p>
              <span className="sr-only">
                multi-school educational operations platform
              </span>
              <div className="space-y-5">
                <h1 className="t-stagger-line t-stagger-line--2 max-w-4xl text-5xl font-semibold leading-tight tracking-normal text-foreground sm:text-6xl lg:text-7xl">
                  CampusDesk is the school operations command center.
                </h1>
                <p className="t-stagger-line t-stagger-line--3 max-w-2xl text-base leading-7 text-muted-foreground sm:text-lg">
                  Built for the real operating rhythm of schools: request
                  access, provision schools, activate modules, and grow into
                  records, admissions, finance, examinations, dashboards, and
                  audit-ready work.
                </p>
              </div>
              <div className="t-stagger-line t-stagger-line--4 flex flex-col gap-3 sm:flex-row">
                <RequestAccessButton />
                <Button asChild size="lg" variant="outline">
                  <Link href="/sign-in">Sign in</Link>
                </Button>
              </div>
              <dl className="t-stagger-line t-stagger-line--5 grid gap-3 pt-2 sm:grid-cols-3">
                {heroMetrics.map((metric) => (
                  <div
                    className="rounded-lg border bg-card p-4 shadow-sm"
                    key={metric.label}
                  >
                    <dt className="text-xs font-medium uppercase tracking-normal text-muted-foreground">
                      {metric.label}
                    </dt>
                    <dd className="mt-2 text-lg font-semibold">
                      {metric.value}
                    </dd>
                  </div>
                ))}
              </dl>
            </div>

            <div
              aria-label="Static dashboard preview for CampusDesk operations"
              className="t-panel t-panel-slide rounded-lg border bg-card p-3 shadow-2xl"
              data-open="true"
            >
              <div className="rounded-md border bg-background">
                <div className="flex flex-wrap items-center justify-between gap-4 border-b p-5">
                  <div>
                    <p className="text-sm font-medium text-muted-foreground">
                      Static dashboard preview
                    </p>
                    <p className="mt-1 text-2xl font-semibold">
                      Platform operating view
                    </p>
                  </div>
                  <span className="rounded-md bg-[#15803D]/10 px-3 py-1 text-sm font-medium text-[#15803D] dark:text-[#86EFAC]">
                    Illustrative sample data
                  </span>
                </div>

                <div className="grid gap-3 p-4 sm:grid-cols-2">
                  {productSignals.map(([label, status, value]) => (
                    <article
                      className="rounded-lg border bg-muted/40 p-4 transition-colors hover:bg-muted/70"
                      key={label}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div>
                          <h2 className="text-sm font-semibold">{label}</h2>
                          <p className="mt-1 text-sm text-muted-foreground">
                            {status}
                          </p>
                        </div>
                        <span className="rounded-md bg-background px-2.5 py-1 text-sm font-semibold">
                          {value}
                        </span>
                      </div>
                    </article>
                  ))}
                </div>

                <div className="grid gap-4 border-t p-4 lg:grid-cols-[1.1fr_0.9fr]">
                  <section className="rounded-lg border bg-[#115E59]/5 p-4 dark:bg-[#D97706]/10">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <h2 className="text-sm font-semibold">
                        Module rollout readiness
                      </h2>
                      <span className="text-sm text-muted-foreground">
                        No live school data
                      </span>
                    </div>
                    <div className="mt-5 space-y-3">
                      {["Records", "Admissions", "Finance", "Examinations"].map(
                        (label, index) => (
                          <div className="space-y-2" key={label}>
                            <div className="flex justify-between gap-3 text-sm">
                              <span>{label}</span>
                              <span className="text-muted-foreground">
                                Preview {index + 1}
                              </span>
                            </div>
                            <div className="h-2 rounded-full bg-background">
                              <div
                                className="h-2 rounded-full bg-[#115E59] dark:bg-[#D97706]"
                                style={{ width: `${82 - index * 12}%` }}
                              />
                            </div>
                          </div>
                        ),
                      )}
                    </div>
                  </section>

                  <aside className="rounded-lg border bg-card p-4">
                    <p className="text-sm font-semibold">
                      A product preview, not live school data
                    </p>
                    <p className="mt-3 text-sm leading-6 text-muted-foreground">
                      This visual communicates operational clarity and admin
                      confidence without fetching Supabase data, exposing
                      protected routes, or implying customer records exist.
                    </p>
                    <div className="mt-4 grid gap-2 text-sm text-muted-foreground">
                      <span>Admin confidence</span>
                      <span>Operational clarity</span>
                      <span>Implementation boundaries</span>
                    </div>
                  </aside>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      <section className="landing-section-reveal mx-auto w-full max-w-7xl px-6 py-20 sm:px-8 lg:px-10">
        <div className="grid gap-10 lg:grid-cols-[0.82fr_1.18fr]">
          <div className="space-y-4">
            <p className="text-sm font-semibold uppercase tracking-normal text-[#D97706]">
              Core value proposition
            </p>
            <h2 className="text-3xl font-semibold tracking-normal sm:text-4xl">
              Built for the real operating rhythm of schools.
            </h2>
            <p className="max-w-2xl leading-7 text-muted-foreground">
              CampusDesk gives schools a credible path from platform onboarding
              into daily administration without mixing schools, bypassing
              authorization, or hiding accountability.
            </p>
          </div>
          <div className="grid gap-4 sm:grid-cols-3">
            {valueProps.map((item) => (
              <article
                className="rounded-lg border bg-card p-5 shadow-sm transition-transform hover:-translate-y-1 hover:border-[#115E59]/35 dark:hover:border-[#D97706]/45"
                key={item.title}
              >
                <h3 className="text-base font-semibold">{item.title}</h3>
                <p className="mt-3 text-sm leading-6 text-muted-foreground">
                  {item.body}
                </p>
              </article>
            ))}
          </div>
          <div className="lg:col-start-2">
            <RequestAccessButton>Request platform access</RequestAccessButton>
          </div>
        </div>
      </section>

      <section className="landing-section-reveal border-y bg-muted/35">
        <div className="mx-auto grid w-full max-w-7xl gap-10 px-6 py-20 sm:px-8 lg:grid-cols-[0.82fr_1.18fr] lg:px-10">
          <div className="space-y-4">
            <p className="text-sm font-semibold uppercase tracking-normal text-[#115E59] dark:text-[#5EEAD4]">
              Features overview
            </p>
            <h2 className="text-3xl font-semibold tracking-normal sm:text-4xl">
              Platform foundations for everyday school operations.
            </h2>
            <p className="leading-7 text-muted-foreground">
              The landing page tells the story of the product without enabling
              protected workflows. Each future module inherits school isolation,
              role checks, module state, and audit expectations.
            </p>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            {platformPillars.map((feature) => (
              <div
                className="flex min-h-24 items-center gap-4 rounded-lg border bg-background p-4 shadow-sm transition-transform hover:-translate-y-0.5"
                key={feature}
              >
                <span className="flex size-9 shrink-0 items-center justify-center rounded-md bg-[#115E59]/10 text-sm font-bold text-[#115E59] dark:bg-[#D97706]/15 dark:text-[#FBBF24]">
                  {feature.slice(0, 1)}
                </span>
                <p className="text-sm font-medium">{feature}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="landing-section-reveal mx-auto w-full max-w-7xl px-6 py-20 sm:px-8 lg:px-10">
        <div className="grid gap-10 lg:grid-cols-[0.82fr_1.18fr]">
          <div className="space-y-4">
            <p className="text-sm font-semibold uppercase tracking-normal text-[#D97706]">
              Why schools choose CampusDesk
            </p>
            <h2 className="text-3xl font-semibold tracking-normal sm:text-4xl">
              Clear adoption, safer access, and less operational sprawl.
            </h2>
          </div>
          <div className="grid gap-4 sm:grid-cols-3">
            {[
              "School teams can begin with foundation controls before domain rollout.",
              "Leaders get a platform that can grow across departments and campuses.",
              "Future modules inherit school isolation, permissions, and audit behavior.",
            ].map((reason) => (
              <article
                className="rounded-lg border bg-card p-5 text-sm leading-6 text-muted-foreground shadow-sm transition-transform hover:-translate-y-1"
                key={reason}
              >
                {reason}
              </article>
            ))}
          </div>
        </div>
      </section>

      <section
        className="landing-section-reveal border-y bg-muted/35"
        id="modules"
      >
        <div className="mx-auto w-full max-w-7xl px-6 py-20 sm:px-8 lg:px-10">
          <div className="max-w-3xl space-y-4">
            <p className="text-sm font-semibold uppercase tracking-normal text-[#115E59] dark:text-[#5EEAD4]">
              Product modules overview
            </p>
            <h2 className="text-3xl font-semibold tracking-normal sm:text-4xl">
              V1 capabilities are separated from future module ideas.
            </h2>
            <p className="leading-7 text-muted-foreground">
              These modules describe the Product V1 direction. Landing Page V2
              is a marketing experience and does not enable domain workflows.
            </p>
          </div>
          <div className="mt-10 grid gap-4 md:grid-cols-2 lg:grid-cols-3">
            {v1Modules.map((module) => (
              <article
                className="rounded-lg border bg-card p-5 shadow-sm transition-transform hover:-translate-y-1 hover:border-[#115E59]/35 dark:hover:border-[#D97706]/45"
                key={module.title}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-base font-semibold">{module.title}</h3>
                  <span className="rounded-md border bg-background px-2.5 py-1 text-xs font-medium text-muted-foreground">
                    {module.status}
                  </span>
                </div>
                <p className="mt-4 text-sm leading-6 text-muted-foreground">
                  {module.body}
                </p>
              </article>
            ))}
          </div>
        </div>
      </section>

      <section
        className="landing-section-reveal mx-auto grid w-full max-w-7xl gap-10 px-6 py-20 sm:px-8 lg:grid-cols-[0.78fr_1.22fr] lg:px-10"
        id="pricing"
      >
        <div className="space-y-4">
          <p className="text-sm font-semibold uppercase tracking-normal text-[#D97706]">
            Pricing preview
          </p>
          <h2 className="text-3xl font-semibold tracking-normal sm:text-4xl">
            Compare rollout directions without locking final prices.
          </h2>
          <p className="leading-7 text-muted-foreground">
            Final commercial terms are confirmed with Platform. This preview helps
            schools understand likely subscription direction before a reviewed
            access request becomes a school.
          </p>
          <RequestAccessButton>Discuss rollout with Platform</RequestAccessButton>
        </div>
        <div className="grid gap-4 md:grid-cols-3">
          {pricingPreview.map((tier) => (
            <article
              className="flex min-h-80 flex-col rounded-lg border bg-card p-5 shadow-sm transition-transform hover:-translate-y-1"
              key={tier.name}
            >
              <p className="text-sm font-medium text-muted-foreground">
                {tier.fit}
              </p>
              <h3 className="mt-2 text-xl font-semibold">{tier.name}</h3>
              <p className="mt-4 flex-1 text-sm leading-6 text-muted-foreground">
                {tier.summary}
              </p>
              <ul className="mt-5 space-y-2 text-sm text-muted-foreground">
                {tier.highlights.map((highlight) => (
                  <li className="flex gap-2" key={highlight}>
                    <span aria-hidden="true" className="text-[#115E59]">
                      -
                    </span>
                    <span>{highlight}</span>
                  </li>
                ))}
              </ul>
              <span className="mt-5 rounded-md bg-[#115E59]/10 px-3 py-2 text-sm font-medium text-[#115E59] dark:bg-[#D97706]/15 dark:text-[#FBBF24]">
                Subscription preview
              </span>
            </article>
          ))}
        </div>
      </section>

      <section className="landing-section-reveal border-y bg-muted/35">
        <div className="mx-auto w-full max-w-7xl px-6 py-20 sm:px-8 lg:px-10">
          <div className="grid gap-10 lg:grid-cols-[0.78fr_1.22fr]">
            <div className="space-y-4">
              <p className="text-sm font-semibold uppercase tracking-normal text-[#115E59] dark:text-[#5EEAD4]">
                Coming soon modules
              </p>
              <h2 className="text-3xl font-semibold tracking-normal sm:text-4xl">
                Future modules are visible, not promised as active workflows.
              </h2>
              <p className="leading-7 text-muted-foreground">
                Roadmap modules are marked as future-facing so schools can see
                the direction without confusing them for currently enabled
                domain features.
              </p>
            </div>
            <div className="flex flex-wrap gap-3">
              {comingSoon.map((moduleName) => (
                <span
                  className="rounded-md border border-dashed bg-background px-4 py-3 text-sm font-medium text-muted-foreground"
                  key={moduleName}
                >
                  {moduleName}
                </span>
              ))}
            </div>
          </div>
        </div>
      </section>

      <section className="landing-section-reveal mx-auto w-full max-w-7xl px-6 py-20 sm:px-8 lg:px-10">
        <div className="grid gap-10 rounded-lg border bg-card p-6 shadow-sm sm:p-8 lg:grid-cols-[0.85fr_1.15fr]">
          <div className="space-y-4">
            <p className="text-sm font-semibold uppercase tracking-normal text-[#D97706]">
              Trusted foundations
            </p>
            <h2 className="text-3xl font-semibold tracking-normal sm:text-4xl">
              Designed to earn trust before the first workflow goes live.
            </h2>
            <p className="leading-7 text-muted-foreground">
              CampusDesk&apos;s marketing surface explains value while keeping
              business boundaries visible. Product interest still flows through
              the reviewed request-access process.
            </p>
          </div>
          <div className="grid gap-3 sm:grid-cols-2" id="trust">
            {trustSignals.map((signal) => (
              <div
                className="rounded-lg border bg-background p-4 text-sm font-medium shadow-sm"
                key={signal}
              >
                {signal}
              </div>
            ))}
          </div>
        </div>
      </section>

      <section
        className="landing-section-reveal mx-auto w-full max-w-7xl px-6 pb-20 sm:px-8 lg:px-10"
        id="request-access"
      >
        <div className="grid gap-6 rounded-lg border bg-[#115E59] p-6 text-white shadow-sm dark:bg-[#7C2D12] sm:p-8 lg:grid-cols-[1fr_auto] lg:items-center">
          <div className="space-y-3">
            <p className="text-sm font-semibold uppercase tracking-normal text-white/75">
              Request Access CTA
            </p>
            <h2 className="text-3xl font-semibold tracking-normal">
              Start with a controlled review.
            </h2>
            <p className="max-w-2xl leading-7 text-white/80">
              Share your school profile and modules of interest. Platform reviews
              each request before any school, account, membership, or module
              activation is created.
            </p>
          </div>
          <RequestAccessButton variant="light">
            Start with a controlled review
          </RequestAccessButton>
        </div>
      </section>

      <section className="border-t bg-muted/35" id="contact">
        <div className="mx-auto grid w-full max-w-7xl gap-8 px-6 py-12 sm:px-8 lg:grid-cols-[1fr_auto] lg:px-10">
          <div>
            <p className="text-sm font-semibold uppercase tracking-normal text-[#D97706]">
              Contact Platform
            </p>
            <h2 className="mt-3 text-2xl font-semibold tracking-normal">
              Talk to the Platform team about early access.
            </h2>
            <p className="mt-3 max-w-2xl text-sm leading-6 text-muted-foreground">
              Use your preferred school contact channel or submit the request
              access form for structured follow-up.
            </p>
          </div>
          <div className="rounded-lg border bg-background p-5 text-sm shadow-sm">
            <p className="font-medium">Early access contact</p>
            <a
              className="mt-2 block rounded-md text-[#115E59] underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring dark:text-[#FBBF24]"
              href="mailto:hello@campusdesk.example"
            >
              hello@campusdesk.example
            </a>
          </div>
        </div>
      </section>
    </main>
  );
}
