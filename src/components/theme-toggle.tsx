"use client";

import { useEffect, useState } from "react";
import { CheckIcon, MonitorIcon, MoonIcon, SunIcon } from "lucide-react";
import { useTheme } from "next-themes";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

const THEME_OPTIONS = [
  { value: "light", label: "Light", icon: SunIcon },
  { value: "dark", label: "Dark", icon: MoonIcon },
  { value: "system", label: "System", icon: MonitorIcon },
] as const;

// Story 8.1: the one shared toggle for every authenticated surface (tenant
// dashboards and Platform both render this through shell-top-bar.tsx, which
// is a single component used by both shells - no separate Platform variant
// needed). Persistence is entirely next-themes' own responsibility
// (localStorage) - nothing here manages it directly.
export function ThemeToggle() {
  const { theme, setTheme } = useTheme();
  // next-themes cannot know the real theme until after mount (it reads
  // localStorage/matchMedia client-side only) - rendering a neutral
  // placeholder icon until then avoids a server/client mismatch flash of
  // the wrong icon.
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  const current =
    THEME_OPTIONS.find((option) => option.value === theme) ?? THEME_OPTIONS[2];
  const CurrentIcon = current.icon;

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          aria-label="Change theme"
          size="icon"
          type="button"
          variant="ghost"
        >
          {mounted ? (
            <CurrentIcon className="size-4" />
          ) : (
            <MonitorIcon className="size-4" />
          )}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {THEME_OPTIONS.map((option) => (
          <DropdownMenuItem
            aria-current={option.value === current.value ? "true" : undefined}
            key={option.value}
            onSelect={() => setTheme(option.value)}
          >
            <option.icon className="size-4" />
            {option.label}
            {option.value === current.value ? (
              <CheckIcon className="ml-auto size-4" />
            ) : null}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
