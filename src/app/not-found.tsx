import Link from "next/link";

import Wordmark from "@/components/landing/wordmark";

export const metadata = {
  title: "Page not found",
};

const NotFound = () => {
  return (
    <main className="flex min-h-screen flex-col bg-field px-6 py-8 text-field-ink sm:px-12 lg:px-16">
      <Wordmark />
      <div className="my-auto max-w-3xl space-y-6 py-14">
        <h1 className="font-display text-[clamp(3rem,8vw,7rem)] font-extrabold leading-[0.96] tracking-[-0.04em]">
          This period is not on the timetable.
        </h1>
        <p className="max-w-[40ch] text-xl leading-snug">
          The page you asked for does not exist, or it moved.
        </p>
        <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
          <Link
            href="/"
            className="inline-flex h-12 items-center bg-ink px-7 text-base font-semibold text-paper transition-colors duration-150 hover:bg-ink-2"
          >
            Back to the start
          </Link>
          <Link
            href="/sign-in"
            className="py-3 underline underline-offset-4 decoration-ink/40 hover:decoration-ink"
          >
            Sign in
          </Link>
        </div>
      </div>
    </main>
  );
};

export default NotFound;
