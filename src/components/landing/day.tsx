"use client";

import { Fragment, useEffect, useRef, useState } from "react";
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { useGSAP } from "@gsap/react";

import { DAY_STAGES } from "@/components/landing/content";
import { DAY_PANELS } from "@/components/landing/day-panels";
import { cn } from "@/lib/utils";

gsap.registerPlugin(useGSAP, ScrollTrigger);

const toMinutes = (t: string) => {
  const [h, m] = t.split(":").map(Number);
  return h * 60 + m;
};
const fmt = (min: number) => {
  const h = Math.floor(min / 60);
  const m = Math.round(min % 60);
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
};

const Day = () => {
  const root = useRef<HTMLElement>(null);
  const clock = useRef<HTMLSpanElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const [index, setIndex] = useState(0);
  const [pinned, setPinned] = useState(false);
  const instant = useRef(false);

  useGSAP(
    () => {
      const mm = gsap.matchMedia();
      mm.add("(min-width: 1024px)", () => {
        setPinned(true);
        const times = DAY_STAGES.map((s) => toMinutes(s.time));
        const last = DAY_STAGES.length - 1;
        const st = ScrollTrigger.create({
          trigger: root.current,
          start: "top 64px",
          end: () => `+=${window.innerHeight * 0.7 * DAY_STAGES.length}`,
          pin: true,
          scrub: true,
          onUpdate: (self) => {
            const p = self.progress * last;
            const i = Math.min(last, Math.round(p));
            setIndex((cur) => (cur === i ? cur : i));
            const lo = Math.min(last - 1, Math.floor(p));
            const min = gsap.utils.interpolate(
              times[lo],
              times[lo + 1],
              p - lo,
            );
            if (clock.current) clock.current.textContent = fmt(min);
            if (bar.current)
              bar.current.style.transform = `scaleY(${self.progress})`;
          },
        });
        const refresh = () => ScrollTrigger.refresh();
        document.fonts?.ready.then(refresh);
        return () => {
          st.kill();
          // Leaving the pinned layout (resize, rotate) must not strand
          // panels at the inline opacity GSAP last set.
          gsap.set(".day-panel", { clearProps: "all" });
          setPinned(false);
        };
      });
      const reduce = window.matchMedia("(prefers-reduced-motion: reduce)");
      instant.current = reduce.matches;
    },
    { scope: root },
  );

  useEffect(() => {
    if (!pinned) return;
    const panels = gsap.utils.toArray<HTMLElement>(".day-panel", root.current);
    panels.forEach((el, i) => {
      const on = i === index;
      gsap.to(el, {
        autoAlpha: on ? 1 : 0,
        y: on ? 0 : i < index ? -24 : 24,
        duration: instant.current ? 0 : on ? 0.45 : 0.25,
        ease: "power3.out",
        overwrite: true,
      });
    });
  }, [index, pinned]);

  return (
    <section
      id="day"
      ref={root}
      aria-labelledby="day-title"
      data-surface="night"
      className="bg-night text-night-ink"
    >
      <div className="mx-auto grid max-w-[1440px] grid-cols-1 gap-10 px-4 py-20 sm:px-8 lg:min-h-[calc(100svh-4rem)] lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:gap-16 lg:px-16 lg:py-14">
        <div className="flex min-w-0 flex-col justify-between gap-10">
          <div>
            <h2
              id="day-title"
              className="max-w-[16ch] font-display text-[clamp(2.5rem,4.6vw,4.5rem)] font-extrabold leading-[1] tracking-[-0.035em]"
            >
              Six desks, one morning to afternoon.
            </h2>
            <p className="mt-5 max-w-[34ch] text-lg text-night-muted">
              Scroll to move the clock. Each hour is a part of the school you
              would otherwise run from a different tool.
            </p>
          </div>

          <div className="hidden lg:block">
            <p
              aria-hidden="true"
              className="font-figure text-[clamp(4rem,8vw,7.5rem)] leading-none tabular-nums text-field"
            >
              <span ref={clock}>07:40</span>
            </p>
            <div className="mt-8 grid grid-cols-[3px_1fr] gap-5">
              <div className="relative bg-night-rule">
                <div
                  ref={bar}
                  className="absolute inset-0 origin-top bg-field"
                  style={{ transform: "scaleY(0)" }}
                />
              </div>
              <ol className="space-y-1">
                {DAY_STAGES.map((s, i) => (
                  <li
                    key={s.id}
                    className={cn(
                      "flex items-baseline gap-4 py-1 transition-colors duration-200",
                      i === index ? "text-night-ink" : "text-night-muted/70",
                    )}
                  >
                    <span className="w-12 font-figure text-sm tabular-nums">
                      {s.time}
                    </span>
                    <span className="text-lg font-semibold">{s.module}</span>
                  </li>
                ))}
              </ol>
            </div>
          </div>
        </div>

        <div
          className={cn(
            "day-stack min-w-0",
            pinned
              ? "relative min-h-[560px] self-center"
              : "flex flex-col gap-12",
          )}
        >
          {DAY_PANELS.map((Panel, i) => {
            const stage = DAY_STAGES[i];
            return (
              <Fragment key={stage.id}>
                <div
                  className={cn(
                    "day-panel flex flex-col gap-4",
                    pinned && "absolute inset-0",
                    pinned && i !== 0 && "invisible opacity-0",
                  )}
                >
                  <div className="flex items-baseline gap-4">
                    <span className="font-figure text-base tabular-nums text-field">
                      {stage.time}
                    </span>
                    <h3 className="text-xl font-semibold">{stage.module}</h3>
                  </div>
                  <p className="max-w-[44ch] text-night-muted">{stage.line}</p>
                  <div>
                    <Panel />
                  </div>
                </div>
              </Fragment>
            );
          })}
        </div>
      </div>
    </section>
  );
};

export default Day;
