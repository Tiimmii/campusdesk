import Link from "next/link";

import { RequestAccessForm } from "@/features/access-requests/request-access-form";

export default function RequestAccessPage() {
  return (
    <main className="min-h-screen bg-background text-foreground">
      <section className="border-b bg-muted/35">
        <div className="mx-auto grid w-full max-w-6xl gap-8 px-6 py-12 sm:px-8 lg:grid-cols-[0.82fr_1.18fr] lg:px-10">
          <div className="space-y-6">
            <Link
              className="inline-flex rounded-md text-sm font-medium text-[#115E59] underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring dark:text-[#FBBF24]"
              href="/"
            >
              Back to CampusDesk
            </Link>
            <div className="space-y-4">
              <p className="text-sm font-semibold uppercase tracking-normal text-[#D97706]">
                CampusDesk access
              </p>
              <h1 className="text-4xl font-semibold tracking-normal sm:text-5xl">
                Request access for your school.
              </h1>
              <p className="max-w-xl leading-7 text-muted-foreground">
                Tell Platform about your institution and the modules you want to
                explore. This request does not create a tenant, user account, or
                membership automatically.
              </p>
            </div>
          </div>

          <div className="rounded-lg border bg-card p-5 shadow-sm sm:p-6">
            <RequestAccessForm />
          </div>
        </div>
      </section>
    </main>
  );
}
