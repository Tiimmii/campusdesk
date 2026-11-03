"use client";

import { useRef, useState } from "react";
import gsap from "gsap";
import { useGSAP } from "@gsap/react";

import {
  SAMPLE_SCHOOLS,
  type SampleSchool,
} from "@/components/landing/content";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { WordmarkGlyph } from "@/components/landing/wordmark";

gsap.registerPlugin(useGSAP);

const FACE: Record<SampleSchool["face"], string> = {
  display: "font-display",
  sans: "font-sans",
  figure: "font-figure",
};

const MODULES = ["Records", "Admissions", "Finance", "Examinations"];

const SchoolMock = ({ school }: { school: SampleSchool }) => (
  <div
    className="grid min-h-[360px] grid-cols-[minmax(0,10rem)_minmax(0,1fr)] bg-paper sm:grid-cols-[13rem_minmax(0,1fr)]"
    style={{ ["--school" as string]: school.color }}
  >
    <div className="school-rail flex flex-col gap-6 bg-[var(--school)] p-4 text-paper sm:p-5">
      <div className="flex items-center gap-2.5">
        <span className="flex size-9 items-center justify-center bg-paper text-sm font-semibold text-[var(--school)]">
          {school.initials}
        </span>
        <span
          className={`${FACE[school.face]} text-sm font-semibold leading-tight`}
        >
          {school.name}
        </span>
      </div>
      <ul className="space-y-1 text-[0.95rem]">
        {MODULES.map((m, i) => (
          <li
            key={m}
            className={
              i === 0
                ? "bg-paper px-3 py-2 font-semibold text-[var(--school)]"
                : "px-3 py-2 text-paper/85"
            }
          >
            {m}
          </li>
        ))}
      </ul>
    </div>
    <div className="flex flex-col gap-5 p-5 sm:p-8">
      <p
        className={`${FACE[school.face]} text-2xl font-extrabold leading-tight sm:text-3xl`}
      >
        {school.name}
      </p>
      <div className="grid gap-3 sm:grid-cols-2">
        {MODULES.map((m) => (
          <div key={m} className="border border-rule p-4">
            <p className="font-semibold">{m}</p>
            <p className="mt-3 inline-flex h-6 items-center bg-[var(--school)] px-2 text-sm text-paper">
              Switched on
            </p>
          </div>
        ))}
      </div>
    </div>
  </div>
);

const Schools = () => {
  const root = useRef<HTMLElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const wash = useRef<HTMLDivElement>(null);
  const [value, setValue] = useState(SAMPLE_SCHOOLS[0].id);
  const [base, setBase] = useState(SAMPLE_SCHOOLS[0].color);

  useGSAP(
    () => {
      const mm = gsap.matchMedia();
      mm.add("(prefers-reduced-motion: no-preference)", () => {
        gsap.from(".schools-head > *", {
          y: 20,
          opacity: 0,
          duration: 0.6,
          stagger: 0.08,
          ease: "power3.out",
          scrollTrigger: {
            trigger: root.current,
            start: "top 70%",
            once: true,
          },
        });
      });
    },
    { scope: root },
  );

  // The stage floods with the chosen school's colour, growing from the tab
  // that was pressed. Reduced motion swaps the colour at once.
  const choose = (school: SampleSchool, trigger: HTMLElement) => {
    if (school.id === value) return;
    setValue(school.id);
    const box = stage.current;
    const layer = wash.current;
    const reduce = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;
    if (!box || !layer || reduce) {
      setBase(school.color);
      return;
    }
    const b = box.getBoundingClientRect();
    const t = trigger.getBoundingClientRect();
    const x = t.left + t.width / 2 - b.left;
    const y = t.top + t.height / 2 - b.top;
    const radius = Math.hypot(
      Math.max(x, b.width - x),
      Math.max(y, b.height - y),
    );
    layer.style.backgroundColor = school.color;
    gsap.killTweensOf(layer);
    gsap.fromTo(
      layer,
      { autoAlpha: 1, clipPath: `circle(0px at ${x}px ${y}px)` },
      {
        clipPath: `circle(${radius}px at ${x}px ${y}px)`,
        duration: 0.7,
        ease: "power3.inOut",
        onComplete: () => {
          setBase(school.color);
          gsap.set(layer, { autoAlpha: 0 });
        },
      },
    );
  };

  return (
    <section
      id="schools"
      ref={root}
      aria-labelledby="schools-title"
      className="bg-paper py-24 text-ink lg:py-36"
    >
      <div className="mx-auto max-w-[1440px] px-4 sm:px-8 lg:px-16">
        <div className="schools-head grid gap-6 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)] lg:items-end">
          <h2
            id="schools-title"
            className="max-w-[18ch] font-display text-[clamp(2.5rem,4.6vw,4.5rem)] font-extrabold leading-[1] tracking-[-0.035em]"
          >
            Every school wears its own colours.
          </h2>
          <p className="max-w-[36ch] text-lg text-ink-muted">
            One platform, many schools. Each keeps its own logo, colour, font
            and data, kept apart in the database itself.
          </p>
        </div>

        <Tabs value={value} className="mt-12">
          <TabsList
            aria-label="Sample schools"
            className="h-auto w-full flex-wrap justify-start gap-2 bg-transparent p-0 group-data-[orientation=horizontal]/tabs:h-auto"
          >
            {SAMPLE_SCHOOLS.map((s) => (
              <TabsTrigger
                key={s.id}
                value={s.id}
                onClick={(e) => choose(s, e.currentTarget)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ")
                    choose(s, e.currentTarget);
                }}
                className="h-11 rounded-none border border-ink/25 px-4 text-[0.95rem] text-ink data-[state=active]:border-ink data-[state=active]:bg-ink data-[state=active]:text-paper data-[state=active]:shadow-none"
              >
                <WordmarkGlyph className="mr-2 size-4" />
                {s.name}
              </TabsTrigger>
            ))}
          </TabsList>

          <div
            ref={stage}
            className="relative mt-6 overflow-hidden p-4 sm:p-10 lg:p-14"
            style={{ backgroundColor: base }}
          >
            <div
              ref={wash}
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 invisible"
            />
            {SAMPLE_SCHOOLS.map((s) => (
              <TabsContent key={s.id} value={s.id} className="relative">
                <SchoolMock school={s} />
              </TabsContent>
            ))}
          </div>
          <p className="mt-3 text-sm text-ink-muted">
            {SAMPLE_SCHOOLS.find((s) => s.id === value)?.note} A sample, set up
            on the Branding page of a school.
          </p>
        </Tabs>
      </div>
    </section>
  );
};

export default Schools;
