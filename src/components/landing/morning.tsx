"use client";

import Image from "next/image";
import { useRef } from "react";
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { useGSAP } from "@gsap/react";

import { PHOTOS } from "@/components/landing/content";

gsap.registerPlugin(useGSAP, ScrollTrigger);

const Morning = () => {
  const root = useRef<HTMLElement>(null);
  const photo = PHOTOS.morning;

  // The photograph opens from a slightly inset frame as it arrives, and the
  // image settles from a small scale. Reduced motion shows it as it is.
  useGSAP(
    () => {
      const mm = gsap.matchMedia();
      mm.add("(prefers-reduced-motion: no-preference)", () => {
        gsap.fromTo(
          ".morning-frame",
          { clipPath: "inset(7% 4% 7% 4%)" },
          {
            clipPath: "inset(0% 0% 0% 0%)",
            ease: "none",
            scrollTrigger: {
              trigger: root.current,
              start: "top 85%",
              end: "top 25%",
              scrub: true,
            },
          },
        );
        gsap.fromTo(
          ".morning-img",
          { scale: 1.12 },
          {
            scale: 1,
            ease: "none",
            scrollTrigger: {
              trigger: root.current,
              start: "top 85%",
              end: "bottom 40%",
              scrub: true,
            },
          },
        );
      });
    },
    { scope: root },
  );

  return (
    <section ref={root} aria-label="Before the first bell" className="bg-paper">
      <figure className="relative">
        <div className="morning-frame h-[clamp(22rem,62vh,40rem)] overflow-hidden">
          <Image
            src={photo.src}
            alt={photo.alt}
            width={photo.width}
            height={photo.height}
            priority
            sizes="100vw"
            className="morning-img h-full w-full object-cover object-[50%_35%]"
          />
        </div>
        <figcaption className="absolute bottom-4 left-4 bg-paper px-3 py-2 text-sm text-ink sm:bottom-8 sm:left-8 lg:left-16">
          <span className="font-figure tabular-nums">07:40</span>, before the
          first bell.
        </figcaption>
      </figure>
    </section>
  );
};

export default Morning;
