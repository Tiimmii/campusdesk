import Link from "next/link";

import Wordmark from "@/components/landing/wordmark";
import { RequestAccessForm } from "@/features/access-requests/request-access-form";

export const metadata = {
  title: "Request access",
  description:
    "Tell CampusDesk about your school and the modules you want to try. Platform staff review every request.",
};

export default function RequestAccessPage() {
  return (
    <main className="min-h-screen bg-background text-foreground">
      <div className="grid min-h-screen lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
        <section className="flex flex-col bg-field px-6 py-8 text-field-ink sm:px-12 lg:px-16">
          <Wordmark />
          <div className="my-auto max-w-xl space-y-6 py-14">
            <h1 className="font-display text-[clamp(3rem,5.4vw,5.5rem)] font-extrabold leading-[0.96] tracking-[-0.04em]">
              Ask for a desk for your school.
            </h1>
            <p className="max-w-[40ch] text-lg leading-snug">
              Tell Platform about your school and the modules you want to try. A
              request does not create an account by itself.
            </p>
          </div>
          <Link
            href="/"
            className="text-sm underline underline-offset-4 decoration-ink/40 hover:decoration-ink"
          >
            Back to the CampusDesk page
          </Link>
        </section>

        <section className="px-6 py-12 sm:px-12 lg:px-16 lg:py-20">
          <div className="mx-auto max-w-xl">
            <RequestAccessForm />
          </div>
        </section>
      </div>
    </main>
  );
}
