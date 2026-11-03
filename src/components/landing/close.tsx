import Link from "next/link";

import Wordmark from "@/components/landing/wordmark";
import { PHOTOS } from "@/components/landing/content";

const Close = () => {
  return (
    <section
      id="access"
      aria-labelledby="close-title"
      className="bg-field text-field-ink"
    >
      <div className="mx-auto max-w-[1440px] px-4 pb-10 pt-24 sm:px-8 lg:px-16 lg:pt-36">
        <h2
          id="close-title"
          className="max-w-[14ch] font-display text-[clamp(3rem,7vw,7rem)] font-extrabold leading-[0.96] tracking-[-0.04em]"
        >
          Ask for a desk for your school.
        </h2>
        <p className="mt-6 max-w-[38ch] text-xl">
          Platform staff review every request before a school is provisioned.
        </p>
        <div className="mt-8 flex flex-wrap items-center gap-x-6 gap-y-3">
          <Link
            href="/request-access"
            className="inline-flex h-12 items-center bg-ink px-7 text-base font-semibold text-paper transition-colors duration-150 hover:bg-ink-2"
          >
            Request access
          </Link>
          <Link
            href="/sign-in"
            className="py-3 underline underline-offset-4 decoration-ink/40 transition-colors duration-150 hover:decoration-ink"
          >
            Sign in to your school
          </Link>
        </div>

        <footer className="mt-24 flex flex-col gap-6 border-t border-ink/30 pt-6 sm:flex-row sm:items-center sm:justify-between">
          <Wordmark />
          <nav aria-label="Footer" className="flex flex-wrap gap-x-6 gap-y-2">
            <a
              href="#day"
              className="py-2.5 hover:underline underline-offset-4"
            >
              The day
            </a>
            <a
              href="#schools"
              className="py-2.5 hover:underline underline-offset-4"
            >
              Schools
            </a>
            <Link
              href="/sign-in"
              className="py-2.5 hover:underline underline-offset-4"
            >
              Sign in
            </Link>
            <Link
              href="/request-access"
              className="py-2.5 hover:underline underline-offset-4"
            >
              Request access
            </Link>
          </nav>
          <p className="text-sm text-ink/70">
            All people, schools and amounts shown are samples. Photographs on
            Unsplash by{" "}
            {Object.values(PHOTOS).map((p, n, all) => (
              <span key={p.credit}>
                <a
                  href={p.page}
                  className="underline underline-offset-4 hover:decoration-2"
                  rel="noreferrer"
                >
                  {p.credit}
                </a>
                {n < all.length - 1
                  ? n === all.length - 2
                    ? " and "
                    : ", "
                  : "."}
              </span>
            ))}
          </p>
        </footer>
      </div>
    </section>
  );
};

export default Close;
