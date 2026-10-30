import Link from "next/link";
import type { ReactNode } from "react";

type AuthShellProps = {
  eyebrow: string;
  title: string;
  description: string;
  children: ReactNode;
  footer?: ReactNode;
};

export function AuthShell({
  eyebrow,
  title,
  description,
  children,
  footer,
}: AuthShellProps) {
  return (
    <main className="auth-experience-shell min-h-screen bg-background text-foreground">
      <section className="grid min-h-screen lg:grid-cols-[minmax(380px,0.42fr)_minmax(0,0.58fr)]">
        <div className="flex min-h-screen items-center justify-center border-r bg-background px-6 py-10 sm:px-8 lg:px-10">
          <div className="auth-experience-card w-full max-w-md space-y-7 rounded-lg border bg-card p-6 shadow-sm sm:p-8">
            <div className="space-y-5">
              <Link
                className="inline-flex items-center gap-3 rounded-md text-sm font-semibold outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring"
                href="/"
              >
                <span className="flex size-9 items-center justify-center rounded-md bg-[#115E59] text-sm font-bold text-white shadow-sm">
                  AS
                </span>
                <span>CampusDesk</span>
              </Link>
              <div className="space-y-3">
                <p className="text-sm font-semibold uppercase tracking-normal text-[#D97706]">
                  {eyebrow}
                </p>
                <h1 className="text-3xl font-semibold leading-tight tracking-normal sm:text-4xl">
                  {title}
                </h1>
                <p className="text-sm leading-6 text-muted-foreground">
                  {description}
                </p>
              </div>
            </div>

            {children}

            {footer ? (
              <div className="border-t pt-5 text-sm text-muted-foreground">
                {footer}
              </div>
            ) : null}
          </div>
        </div>

        <aside
          aria-label="CampusDesk platform access visual"
          className="auth-product-visual relative hidden min-h-screen lg:block"
        >
          <img
            alt=""
            className="h-full w-full object-cover"
            src="/img/background_image.jpg"
          />
        </aside>
      </section>
    </main>
  );
}
