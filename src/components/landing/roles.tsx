"use client";

import { useRef } from "react";
import gsap from "gsap";
import { useGSAP } from "@gsap/react";

import { ROLES } from "@/components/landing/content";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";

gsap.registerPlugin(useGSAP);

const Roles = () => {
  const root = useRef<HTMLElement>(null);

  useGSAP(
    () => {
      const mm = gsap.matchMedia();
      mm.add("(prefers-reduced-motion: no-preference)", () => {
        gsap.from(".roles-reveal", {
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

  return (
    <section
      id="roles"
      ref={root}
      data-surface="night"
      aria-labelledby="roles-title"
      className="bg-night py-24 text-night-ink lg:py-36"
    >
      <div className="mx-auto max-w-[1440px] px-4 sm:px-8 lg:px-16">
        <div className="roles-reveal grid gap-6 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)] lg:items-end">
          <h2
            id="roles-title"
            className="max-w-[14ch] font-display text-[clamp(2.5rem,4.6vw,4.5rem)] font-extrabold leading-[1] tracking-[-0.035em]"
          >
            Five people, five front doors.
          </h2>
          <p className="max-w-[36ch] text-lg text-night-muted">
            Each role opens on its own dashboard. Schools can build custom roles
            down to a single permission.
          </p>
        </div>

        <Accordion
          type="single"
          collapsible
          defaultValue={ROLES[2].id}
          className="roles-reveal mt-12 border-t border-night-ink/60"
        >
          {ROLES.map((role) => (
            <AccordionItem
              key={role.id}
              value={role.id}
              className="border-b border-night-rule"
            >
              <AccordionTrigger className="group items-baseline gap-6 py-6 text-left transition-colors duration-150 hover:text-field hover:no-underline data-[state=open]:text-field lg:py-8">
                <span className="font-display text-[clamp(2rem,5vw,4.5rem)] font-extrabold leading-none tracking-[-0.035em]">
                  {role.name}
                </span>
              </AccordionTrigger>
              <AccordionContent className="max-w-[52ch] pb-8 text-lg text-night-muted">
                {role.sees}
              </AccordionContent>
            </AccordionItem>
          ))}
        </Accordion>
      </div>
    </section>
  );
};

export default Roles;
