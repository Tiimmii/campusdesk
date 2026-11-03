import type { Metadata } from "next";

import Nav from "@/components/landing/nav";
import Hero from "@/components/landing/hero";
import Morning from "@/components/landing/morning";
import Day from "@/components/landing/day";
import Schools from "@/components/landing/schools";
import ExamDemo from "@/components/landing/exam-demo";
import Roles from "@/components/landing/roles";
import Close from "@/components/landing/close";
import LandingChat from "@/features/chat/components/landing-chat";

export const metadata: Metadata = {
  title: "The school day, run from one desk",
  description:
    "CampusDesk runs admissions, attendance, exams, fees and parent updates for schools with more than one site.",
};

const page = () => {
  return (
    <>
      <a
        href="#day"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[600] focus:bg-ink focus:px-4 focus:py-2 focus:text-paper"
      >
        Skip to the day
      </a>
      <Nav />
      <main>
        <Hero />
        <Morning />
        <Day />
        <Schools />
        <ExamDemo />
        <Roles />
        <Close />
      </main>
      <LandingChat />
    </>
  );
};

export default page;
