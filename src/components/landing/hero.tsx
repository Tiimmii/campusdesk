"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import gsap from "gsap";
import { useGSAP } from "@gsap/react";

import { DAY_STAGES } from "@/components/landing/content";
import { cn } from "@/lib/utils";

gsap.registerPlugin(useGSAP);

const ROW_H = 64;
const REST_ROW = 1;

const Hero = () => {
  const root = useRef<HTMLElement>(null);
  const marker = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState(REST_ROW);

  useGSAP(
    () => {
      const mm = gsap.matchMedia();
      mm.add("(prefers-reduced-motion: no-preference)", () => {
        const tl = gsap.timeline({ defaults: { ease: "power3.out" } });
        tl.from(".hero-line", {
          y: 28,
          opacity: 0,
          duration: 0.6,
          stagger: 0.08,
        })
          .from(
            ".hero-fade",
            { y: 12, opacity: 0, duration: 0.5, stagger: 0.06 },
            "-=0.4",
          )
          .from(
            ".hero-row",
            { y: 14, opacity: 0, duration: 0.4, stagger: 0.05 },
            "-=0.5",
          );
      });
    },
    { scope: root },
  );

  useEffect(() => {
    const el = marker.current;
    if (!el) return;
    const reduce = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;
    gsap.to(el, {
      y: active * ROW_H,
      duration: reduce ? 0 : 0.35,
      ease: "power3.out",
      overwrite: true,
    });
  }, [active]);

  return (
    <section
      ref={root}
      className="bg-field text-field-ink"
      aria-labelledby="hero-title"
    >
      <div className="mx-auto grid min-h-[calc(100svh-4rem)] max-w-[1440px] grid-cols-1 items-center gap-12 px-4 py-14 sm:px-8 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)] lg:gap-16 lg:px-16 lg:py-10">
        <div>
          <h1
            id="hero-title"
            className="min-w-0 break-words font-display text-[clamp(3.25rem,6.3vw,6.5rem)] font-extrabold leading-[0.96] tracking-[-0.04em] [overflow-wrap:break-word]"
          >
            <span className="hero-line block">The school day,</span>
            <span className="hero-line block">run from one desk.</span>
          </h1>
          <p className="hero-fade mt-8 max-w-[30ch] text-xl leading-snug">
            Admissions, attendance, exams and fees for schools with more than
            one site.
          </p>
          <div className="hero-fade mt-8 flex flex-wrap items-center gap-x-6 gap-y-3">
            <Link
              href="/request-access"
              className="inline-flex h-12 items-center bg-ink px-7 text-base font-semibold text-paper transition-colors duration-150 hover:bg-ink-2"
            >
              Request access
            </Link>
            <Link
              href="/sign-in"
              className="py-3 text-base underline underline-offset-4 decoration-ink/40 transition-colors duration-150 hover:decoration-ink"
            >
              Sign in to your school
            </Link>
          </div>
        </div>

        <div className="hero-fade">
          <p className="mb-3 text-sm text-ink/70" id="board-caption">
            Today, as the desk sees it. Point at a bell.
          </p>
          <div
            role="list"
            aria-labelledby="board-caption"
            className="relative border-y border-ink bg-paper"
            onMouseLeave={() => setActive(REST_ROW)}
          >
            <div
              ref={marker}
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-0 top-0 h-16 bg-ink"
              style={{ transform: `translateY(${REST_ROW * ROW_H}px)` }}
            />
            {DAY_STAGES.map((stage, i) => (
              <a
                key={stage.id}
                role="listitem"
                href="#day"
                onMouseEnter={() => setActive(i)}
                onFocus={() => setActive(i)}
                onBlur={() => setActive(REST_ROW)}
                className={cn(
                  "hero-row relative grid h-16 grid-cols-[5rem_1fr] items-center gap-3 border-b border-rule px-4 transition-colors duration-150 last:border-b-0",
                  active === i ? "text-field" : "text-ink",
                )}
              >
                <span className="font-figure text-base tabular-nums">
                  {stage.time}
                </span>
                <span className="text-lg font-semibold">{stage.module}</span>
              </a>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
};

export default Hero;
