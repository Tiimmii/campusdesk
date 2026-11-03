"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { MessageCircleIcon, SearchIcon, UserIcon } from "lucide-react";

import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import type { NavGroup } from "@/components/app-shell/mobile-nav-sheet";
import { openAssistant } from "@/features/chat/components/assistant-events";
import {
  searchPeople,
  type PersonHit,
} from "@/features/desk/people-search-action";

// Rework phase 1: replaces the page-only "Jump to a page" dialog. Pages come
// from the viewer's permitted nav (same source as the phone drawer); in a
// school workspace it also finds people by name through searchPeople, which
// runs under the viewer's own RLS.
export function CommandPalette({
  groups,
  tenantSlug = null,
  assistantAvailable = false,
}: {
  groups: NavGroup[];
  tenantSlug?: string | null;
  // Only when the assistant is mounted for this school; otherwise the entry
  // would do nothing.
  assistantAvailable?: boolean;
}) {
  const [open, setOpen] = React.useState(false);
  const [query, setQuery] = React.useState("");
  const [people, setPeople] = React.useState<PersonHit[]>([]);
  const [searching, setSearching] = React.useState(false);
  const router = useRouter();

  React.useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.repeat) return;
      if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== "k")
        return;
      // Never steal ⌘K from another text field on the page (a filter box,
      // a form input). The palette's own input is inside the dialog, which
      // Escape closes.
      const target = event.target;
      if (
        target instanceof HTMLElement &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.isContentEditable)
      ) {
        return;
      }
      event.preventDefault();
      setOpen((current) => !current);
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  React.useEffect(() => {
    if (!open) {
      setQuery("");
      setPeople([]);
    }
  }, [open]);

  // Debounced people lookup; a stale response never overwrites a newer one.
  React.useEffect(() => {
    if (!tenantSlug || query.trim().length < 2) {
      setPeople([]);
      setSearching(false);
      return;
    }
    let cancelled = false;
    setSearching(true);
    const timer = window.setTimeout(async () => {
      try {
        const hits = await searchPeople(tenantSlug, query);
        if (!cancelled) setPeople(hits);
      } catch {
        if (!cancelled) setPeople([]);
      } finally {
        if (!cancelled) setSearching(false);
      }
    }, 220);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [query, tenantSlug]);

  const pages = React.useMemo(() => {
    const seen = new Set<string>();
    return groups.flatMap((group) =>
      group.items.filter((item) => {
        if (seen.has(item.href)) return false;
        seen.add(item.href);
        return true;
      }),
    );
  }, [groups]);

  function go(href: string) {
    setOpen(false);
    router.push(href);
  }

  return (
    <>
      <button
        type="button"
        aria-label="Search or jump to"
        onClick={() => setOpen(true)}
        className="inline-flex h-9 items-center gap-2 whitespace-nowrap rounded-sm border border-input bg-background px-2.5 text-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:w-60"
      >
        <SearchIcon aria-hidden="true" className="size-4 shrink-0" />
        <span className="hidden flex-1 text-left sm:inline">
          {tenantSlug ? "Find a person or page" : "Jump to a page"}
        </span>
        <kbd className="hidden rounded-sm border px-1.5 font-figure text-xs sm:inline">
          ⌘K
        </kbd>
      </button>
      <CommandDialog
        description="Search pages you can open and, in a school, people by name."
        onOpenChange={setOpen}
        open={open}
        title="Search"
      >
        <CommandInput
          onValueChange={setQuery}
          placeholder={
            tenantSlug ? "Type a name or a page..." : "Type a page..."
          }
          value={query}
        />
        <CommandList>
          <CommandEmpty>
            {searching ? "Searching..." : "Nothing matches that."}
          </CommandEmpty>
          {people.length > 0 ? (
            <CommandGroup heading="People">
              {people.map((person) => (
                <CommandItem
                  key={person.id}
                  onSelect={() => go(person.href)}
                  // cmdk filters on value; the server already matched these.
                  value={`${person.name} ${person.detail ?? ""} ${query}`}
                >
                  <UserIcon aria-hidden="true" />
                  <span className="truncate">{person.name}</span>
                  <span className="ml-auto text-xs text-muted-foreground">
                    {person.kind}
                  </span>
                </CommandItem>
              ))}
            </CommandGroup>
          ) : null}
          {tenantSlug && assistantAvailable ? (
            <CommandGroup heading="Assistant">
              <CommandItem
                onSelect={() => {
                  setOpen(false);
                  openAssistant();
                }}
                value="Ask the assistant"
              >
                <MessageCircleIcon aria-hidden="true" />
                Ask the assistant
              </CommandItem>
            </CommandGroup>
          ) : null}
          <CommandGroup heading="Go to">
            {pages.map((item) => (
              <CommandItem
                key={item.href}
                onSelect={() => go(item.href)}
                value={item.label}
              >
                <item.icon aria-hidden="true" />
                {item.label}
              </CommandItem>
            ))}
          </CommandGroup>
        </CommandList>
      </CommandDialog>
    </>
  );
}
