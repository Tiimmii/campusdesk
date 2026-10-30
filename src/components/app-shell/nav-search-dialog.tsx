"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { SearchIcon } from "lucide-react";

import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { NavGroup } from "@/components/app-shell/mobile-nav-sheet";

const inputClassName =
  "h-10 w-full rounded-md border border-input bg-background px-3 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring";

// Story 9.2 (AC1, Resolved Decision 7): searches over the user's own
// PERMITTED navigation (the exact same groups already computed for
// MobileNavSheet, passed straight through - not a second data source), not
// tenant records. Genuinely satisfies "I understand where I am acting and
// what I can do" without building a whole new cross-entity data-search
// backend, which belongs to a separate, much larger feature.
export function NavSearchDialog({ groups }: { groups: NavGroup[] }) {
  const [open, setOpen] = React.useState(false);
  const [query, setQuery] = React.useState("");
  const router = useRouter();

  React.useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.repeat) return;
      if (!(event.metaKey || event.ctrlKey) || event.key !== "k") return;
      // Review fix: without this, ⌘K/Ctrl+K would hijack focus and steal
      // keystrokes out of any other text field on the page (a filter search
      // box, a form input) since this listener is on window, not scoped to
      // this component's own trigger.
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
    }
  }, [open]);

  // Review fix: dedupe by href - if a page were ever legitimately listed in
  // two nav groups, flatMap would produce a duplicate React key and a
  // duplicate row.
  const items = React.useMemo(() => {
    const seen = new Set<string>();
    const deduped: NavGroup["items"] = [];
    for (const item of groups.flatMap((group) => group.items)) {
      if (seen.has(item.href)) continue;
      seen.add(item.href);
      deduped.push(item);
    }
    return deduped;
  }, [groups]);
  const normalizedQuery = query.trim().toLowerCase();
  const results = normalizedQuery
    ? items.filter((item) => item.label.toLowerCase().includes(normalizedQuery))
    : items;

  function close() {
    setOpen(false);
  }

  // Review fix: Enter previously did nothing - a search palette opened via
  // a keyboard shortcut should let a keyboard-only user commit to the top
  // result without reaching for the mouse or tabbing into the list.
  function onInputKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Enter" && results[0]) {
      event.preventDefault();
      close();
      router.push(results[0].href);
    }
  }

  return (
    <>
      <button
        type="button"
        aria-label="Search navigation"
        onClick={() => setOpen(true)}
        className="inline-flex size-9 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
      >
        <SearchIcon className="size-4" />
      </button>
      <Dialog onOpenChange={setOpen} open={open}>
        <DialogContent className="max-w-md gap-3 p-0">
          <DialogHeader className="px-4 pt-4">
            <DialogTitle>Jump to a page</DialogTitle>
          </DialogHeader>
          <div className="px-4">
            <input
              autoFocus
              aria-label="Search navigation"
              className={inputClassName}
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={onInputKeyDown}
              placeholder="Search pages you can access..."
              type="search"
              value={query}
            />
          </div>
          <ul className="max-h-80 overflow-y-auto px-2 pb-2">
            {results.length === 0 ? (
              <li className="px-2 py-6 text-center text-sm text-muted-foreground">
                No matching pages.
              </li>
            ) : (
              results.map((item) => (
                <li key={item.href}>
                  {/* Review fix: previously also called router.push(item.href)
                      in onClick - Link's own navigation already fires on
                      click, so both were racing to navigate to the same
                      href. Closing the dialog is all this handler needs to do. */}
                  <Link
                    href={item.href}
                    onClick={close}
                    className="flex items-center gap-3 rounded-md px-3 py-2 text-sm font-medium text-foreground transition-colors hover:bg-muted"
                  >
                    <item.icon className="size-4 shrink-0 text-muted-foreground" />
                    {item.label}
                  </Link>
                </li>
              ))
            )}
          </ul>
        </DialogContent>
      </Dialog>
    </>
  );
}
