"use client";

import Image from "next/image";
import Link from "next/link";
import { useRef } from "react";
import type { ReactNode } from "react";
import gsap from "gsap";
import { useGSAP } from "@gsap/react";

import Wordmark from "@/components/landing/wordmark";
import { DAY_STAGES, PHOTOS } from "@/components/landing/content";

gsap.registerPlugin(useGSAP);

type AuthShellProps = {
  // Kept so existing call sites compile; the redesigned shell no longer
  // renders a label above the title.
  eyebrow?: string;
  title: string;
  description: string;
  children: ReactNode;
  footer?: ReactNode;
};

export function AuthShell({
  title,
  description,
  children,
  footer,
}: AuthShellProps) {
  const root = useRef<HTMLElement>(null);

  useGSAP(
    () => {
      const mm = gsap.matchMedia();
      mm.add("(prefers-reduced-motion: no-preference)", () => {
        gsap
          .timeline({ defaults: { ease: "power3.out" } })
          .from(".auth-in", { y: 16, opacity: 0, duration: 0.5, stagger: 0.07 })
          .from(
            ".auth-bell",
            { x: 24, opacity: 0, duration: 0.45, stagger: 0.06 },
            "-=0.5",
          );
      });
    },
    { scope: root },
  );

  return (
    <main
      ref={root}
      className="auth-experience-shell min-h-screen bg-background text-foreground"
    >
      <section className="grid min-h-screen lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
        <div className="flex min-h-screen flex-col px-6 py-8 sm:px-12 lg:px-16">
          <Wordmark className="auth-in" />
          <div className="my-auto w-full max-w-md space-y-8 py-12">
            <div className="auth-in space-y-4">
              <h1 className="font-display text-5xl font-extrabold leading-none tracking-[-0.035em] sm:text-6xl">
                {title}
              </h1>
              <p className="text-base leading-6 text-muted-foreground">
                {description}
              </p>
            </div>

            <div className="auth-in">{children}</div>

            {footer ? (
              <div className="auth-in border-t pt-5 text-sm text-muted-foreground">
                {footer}
              </div>
            ) : null}
          </div>
          <Link
            href="/"
            className="auth-in text-sm text-muted-foreground underline underline-offset-4 hover:text-foreground"
          >
            Back to the CampusDesk page
          </Link>
        </div>

        <aside
          aria-hidden="true"
          data-surface="night"
          className="hidden min-h-screen flex-col bg-night text-night-ink lg:flex"
        >
          <div className="relative min-h-0 flex-1 overflow-hidden">
            <Image
              src={PHOTOS.shadow.src}
              alt=""
              fill
              priority
              sizes="55vw"
              className="auth-photo object-cover object-[50%_45%]"
            />
          </div>
          <ol className="mx-16 mb-12 mt-8 border-t border-night-ink/60">
            {DAY_STAGES.map((s) => (
              <li
                key={s.id}
                className="auth-bell grid grid-cols-[5.5rem_1fr] items-baseline border-b border-night-rule py-2.5"
              >
                <span className="font-figure text-lg tabular-nums">
                  {s.time}
                </span>
                <span className="font-display text-2xl font-extrabold tracking-[-0.03em]">
                  {s.module}
                </span>
              </li>
            ))}
          </ol>
        </aside>
      </section>
    </main>
  );
}
