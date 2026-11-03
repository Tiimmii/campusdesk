"use client";

import { useRef, useState } from "react";
import gsap from "gsap";
import { useGSAP } from "@gsap/react";

import Image from "next/image";

import { EXAM_QUESTION, PHOTOS } from "@/components/landing/content";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";

gsap.registerPlugin(useGSAP);

type Entry = { id: number; text: string };

const stamp = () =>
  new Date().toLocaleTimeString("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });

const ExamDemo = () => {
  const root = useRef<HTMLElement>(null);
  const [online, setOnline] = useState(true);
  const [picked, setPicked] = useState<string | null>(null);
  const [pending, setPending] = useState<string[]>([]);
  const [log, setLog] = useState<Entry[]>([]);

  useGSAP(
    () => {
      const mm = gsap.matchMedia();
      mm.add("(prefers-reduced-motion: no-preference)", () => {
        gsap.from(".exam-reveal", {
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

  const push = (text: string) =>
    setLog((cur) =>
      [{ id: Date.now() + cur.length, text }, ...cur].slice(0, 4),
    );

  const choose = (opt: string) => {
    setPicked(opt);
    if (online) {
      push(`${stamp()}  Answer ${opt} saved to the server`);
    } else {
      setPending((p) => [...p, opt]);
      push(`${stamp()}  Answer ${opt} kept on this device`);
    }
  };

  const toggle = (next: boolean) => {
    setOnline(next);
    if (next && pending.length) {
      push(
        `${stamp()}  Connection back. ${pending.length} kept answer${pending.length > 1 ? "s" : ""} synced`,
      );
      setPending([]);
    }
  };

  return (
    <section
      id="exams"
      ref={root}
      aria-labelledby="exam-title"
      className="bg-paper-2 py-24 text-ink lg:py-36"
    >
      <div className="mx-auto grid max-w-[1440px] gap-12 px-4 sm:px-8 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:items-center lg:gap-16 lg:px-16">
        <div className="exam-reveal">
          <h2
            id="exam-title"
            className="max-w-[14ch] font-display text-[clamp(2.5rem,4.6vw,4.5rem)] font-extrabold leading-[1] tracking-[-0.035em]"
          >
            Lose the signal. Keep the answer.
          </h2>
          <p className="mt-5 max-w-[34ch] text-lg text-ink-muted">
            Timed papers save as students work and recover when the network
            comes back. Try it.
          </p>
          <figure className="mt-8 max-w-[24rem] lg:mt-10">
            <Image
              src={PHOTOS.lesson.src}
              alt={PHOTOS.lesson.alt}
              width={PHOTOS.lesson.width}
              height={PHOTOS.lesson.height}
              sizes="384px"
              priority
              className="aspect-[4/3] w-full object-cover lg:aspect-[4/5] object-[50%_40%]"
            />
          </figure>
        </div>

        <div className="exam-reveal border border-ink/20 bg-paper p-5 sm:p-8">
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-rule pb-5">
            <p className="font-display text-xl font-extrabold">
              Question 14 of 20
            </p>
            <label className="flex items-center gap-3 text-[0.95rem]">
              <span className="font-semibold">
                {online ? "Connected" : "Offline"}
              </span>
              <Switch
                checked={online}
                onCheckedChange={toggle}
                aria-label="Simulate the connection"
              />
            </label>
          </div>

          <p className="mt-6 text-2xl font-semibold leading-snug">
            {EXAM_QUESTION.prompt}
          </p>
          <div
            role="radiogroup"
            aria-label="Answers"
            className="mt-5 grid grid-cols-2 gap-2 sm:grid-cols-4"
          >
            {EXAM_QUESTION.options.map((opt) => (
              <button
                key={opt}
                type="button"
                role="radio"
                aria-checked={picked === opt}
                onClick={() => choose(opt)}
                className={cn(
                  "h-14 border font-figure text-xl tabular-nums transition-colors duration-150",
                  picked === opt
                    ? "border-ink bg-ink text-paper"
                    : "border-ink/25 bg-paper hover:border-ink hover:bg-field",
                )}
              >
                {opt}
              </button>
            ))}
          </div>

          <div
            role="status"
            aria-live="polite"
            className={cn(
              "mt-6 flex min-h-11 items-center px-4 text-[0.95rem] font-semibold",
              online ? "bg-field text-field-ink" : "bg-pen text-paper",
            )}
          >
            {online
              ? "Saved. Nothing waiting."
              : pending.length
                ? `${pending.length} answer${pending.length > 1 ? "s" : ""} kept on this device, waiting for the network.`
                : "Offline. Answers will be kept on this device."}
          </div>

          <ul className="mt-5 min-h-[7rem] space-y-1.5 font-figure text-sm tabular-nums text-ink-muted">
            {log.length === 0 && <li>Choose an answer to see it saved.</li>}
            {log.map((e) => (
              <li key={e.id} className="whitespace-pre-wrap">
                {e.text}
              </li>
            ))}
          </ul>
        </div>
      </div>
    </section>
  );
};

export default ExamDemo;
