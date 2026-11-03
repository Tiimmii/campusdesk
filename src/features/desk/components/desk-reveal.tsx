"use client";

import { useRef } from "react";
import type { ReactNode } from "react";
import gsap from "gsap";
import { useGSAP } from "@gsap/react";

gsap.registerPlugin(useGSAP);

// One entrance for the whole desk: the heading settles, then the queue rows
// slide in from the left like papers dealt onto a desk. Content is visible
// without scripting; reduced motion skips the tween entirely.
export function DeskReveal({ children }: { children: ReactNode }) {
  const root = useRef<HTMLDivElement>(null);

  useGSAP(
    () => {
      const mm = gsap.matchMedia();
      mm.add("(prefers-reduced-motion: no-preference)", () => {
        gsap
          .timeline({ defaults: { ease: "power3.out" } })
          .from(".desk-in", {
            y: 14,
            opacity: 0,
            duration: 0.45,
            stagger: 0.06,
          })
          .from(
            ".desk-row",
            { x: -18, opacity: 0, duration: 0.4, stagger: 0.05 },
            "-=0.3",
          );
      });
    },
    { scope: root },
  );

  return <div ref={root}>{children}</div>;
}

// Rendered on the client so the date is the viewer's own day, not the
// server's.
export function DeskDate() {
  const now = new Date();
  return (
    <span suppressHydrationWarning>
      {now.toLocaleDateString(undefined, {
        weekday: "long",
        day: "numeric",
        month: "long",
      })}
    </span>
  );
}
