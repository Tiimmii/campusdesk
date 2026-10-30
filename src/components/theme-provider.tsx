"use client";

import { ThemeProvider as NextThemesProvider } from "next-themes";
import type { ComponentProps } from "react";

// Wraps next-themes' own provider so the root layout only imports one
// project-local component, matching this codebase's existing pattern of
// keeping third-party primitives behind a thin local wrapper (see
// components/ui/*). attribute="class" matches tailwind.config.ts's
// darkMode: ["class"] strategy - toggling next-themes' state is what
// actually flips the .dark class on <html>. disableTransitionOnChange
// avoids a jarring color-transition flash across every themed element the
// instant the user switches themes.
//
// {...props} is spread BEFORE the fixed props, not after (code review
// fix) - a future caller passing attribute/defaultTheme/enableSystem/
// disableTransitionOnChange would otherwise silently override these,
// e.g. changing attribute away from "class" would desync from
// tailwind.config.ts's darkMode: ["class"] strategy this whole system
// depends on. These four are fixed by design, not configurable per call
// site.
export function ThemeProvider({
  children,
  ...props
}: ComponentProps<typeof NextThemesProvider>) {
  return (
    <NextThemesProvider
      {...props}
      attribute="class"
      defaultTheme="system"
      enableSystem
      disableTransitionOnChange
    >
      {children}
    </NextThemesProvider>
  );
}
