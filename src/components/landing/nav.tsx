import Link from "next/link";

import Wordmark from "@/components/landing/wordmark";
import { NAV_LINKS } from "@/components/landing/content";

const Nav = () => {
  return (
    <header className="sticky top-0 z-[300] border-b border-ink/15 bg-field text-field-ink">
      <div className="mx-auto flex h-16 max-w-[1440px] items-center justify-between gap-4 px-4 sm:px-8 lg:px-16">
        <Wordmark />
        <nav
          aria-label="Sections"
          className="hidden items-center gap-8 md:flex"
        >
          {NAV_LINKS.map((link) => (
            <a
              key={link.href}
              href={link.href}
              className="text-[0.95rem] underline-offset-4 transition-colors duration-150 hover:underline"
            >
              {link.label}
            </a>
          ))}
        </nav>
        <div className="flex items-center gap-3">
          <Link
            href="/sign-in"
            className="hidden px-2 py-3 text-[0.95rem] underline-offset-4 hover:underline sm:block"
          >
            Sign in
          </Link>
          <Link
            href="/request-access"
            className="inline-flex h-11 items-center whitespace-nowrap bg-ink px-5 text-[0.95rem] font-semibold text-paper transition-colors duration-150 hover:bg-ink-2"
          >
            Request access
          </Link>
        </div>
      </div>
    </header>
  );
};

export default Nav;
