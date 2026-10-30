"use client";

import { useEffect, useState } from "react";
import NextTopLoader from "nextjs-toploader";
import { useTheme } from "next-themes";

import { CAMPUSDESK_TOKENS } from "@/lib/theme/tokens";

// Code review fix (s12-1), extended by s12-2/s12-3: NextTopLoader takes a
// literal color prop, not a CSS class, so unlike every other brand surface
// in this design system it can't read --primary directly via a Tailwind
// class - it must read the CSS custom property's live computed value
// instead. This is deliberate, not a workaround: reading the computed
// value (rather than picking from a static CampusDesk-only token map) means
// this component automatically reflects whatever --primary currently
// resolves to - the default CampusDesk teal on Platform/unbranded tenants, or a
// tenant's own color once TenantShell's document-wide :root/.dark override
// (Resolved Decision 6) is in effect - with zero tenant-awareness code
// living in this file. Falls back to the static CAMPUSDESK_TOKENS pair only
// if getComputedStyle ever returns an empty string (defensive; --primary is
// always defined in globals.css). resolvedTheme (not theme) is used
// deliberately - it resolves "system" to the actual light/dark value,
// matching what the CSS cascade is doing, and re-reading on every
// resolvedTheme change keeps the color in sync when the user toggles
// theme. The mount guard avoids a hydration mismatch, same reasoning as
// theme-toggle.tsx's identical pattern.
//
// s12-3 fix: a single read-on-mount raced against TenantShell's own
// tenant-color <style> override. ThemedTopLoader lives in the root layout
// and mounts immediately; TenantShell is a Server Component nested behind
// a <Suspense> boundary in the tenant layout and streams in asynchronously
// - reading getComputedStyle before that stream resolves locks in the
// default CampusDesk teal and never re-reads it, which is exactly the
// "loader bar still green on a branded tenant" bug this was reported as.
// A MutationObserver watching the whole document for child insertions
// catches the moment that <style> tag actually lands and re-reads
// --primary's now-current value - robust regardless of how long streaming
// takes, with no polling/fixed-delay guesswork.
//
// Code review fix, corrected three times now:
//
// Attempt 1 disconnected the observer after the *first* DOM mutation it
// saw, to address a (valid) performance complaint about it running for the
// whole session. That was wrong - the first mutation anywhere on the page
// is essentially never guaranteed to be the specific tenant-color <style>
// tag landing (hydration reconciliation, other Suspense boundaries,
// unrelated component mounts all fire mutations too) - disconnecting on
// whichever one happens to arrive first reintroduced the exact "loader bar
// doesn't match the tenant's color" bug this mechanism exists to fix, just
// non-deterministically instead of always.
//
// Attempt 2 bounded the observer by a fixed 5-second timeout instead. Still
// wrong, for a different reason: the Suspense boundary it's waiting on does
// real async work (tenant context resolution + a branding query) - on a
// slow dev server, a cold Turbopack compile, or just DB latency, that can
// legitimately take longer than any fixed guess, and the exact same bug
// resurfaces the moment reality is slower than the constant.
//
// Attempt 3 disconnected once the computed --primary value changed from
// its value at mount. This fixed the original "loader bar green on a
// branded tenant" report, but broke a case that report never covered:
// ThemedTopLoader lives in the root layout and never unmounts across
// client-side navigation for the rest of the browser session - it isn't a
// one-shot "default -> tenant" transition, it's however many times the
// user navigates in and out of a branded tenant's DOM subtree (sign out to
// the landing/sign-in page, sign into a *different* tenant, etc.). Once
// the observer caught the *first* transition it permanently stopped
// watching, so the loader bar kept showing a tenant's leftover color on
// every subsequently-visited unbranded page for the rest of the session -
// reported live: "tenant branding... seems to affect the landing page and
// sign in pages" after navigating away from a branded tenant.
//
// This version never disconnects for value-change reasons at all - it
// recomputes on every mutation for as long as the component is mounted
// (i.e., the whole session), so every transition is caught, not just the
// first. Debounced (150ms of DOM-mutation quiet time) so it doesn't pay a
// synchronous getComputedStyle recalculation on every single mutation
// during a busy page's normal render churn (the original, still-valid
// performance concern from Attempt 1) - a settle-and-recompute is cheap
// and correct regardless of how many transitions happen across a session,
// unlike disconnecting ever was.
const RECOMPUTE_DEBOUNCE_MS = 150;

export function ThemedTopLoader() {
  const { resolvedTheme } = useTheme();
  const [mounted, setMounted] = useState(false);
  const [color, setColor] = useState<string>(CAMPUSDESK_TOKENS.PRIMARY_TEAL);

  useEffect(() => {
    setMounted(true);

    function computeColor() {
      const primaryHsl = getComputedStyle(document.documentElement)
        .getPropertyValue("--primary")
        .trim();
      return primaryHsl
        ? `hsl(${primaryHsl})`
        : resolvedTheme === "dark"
          ? CAMPUSDESK_TOKENS.PRIMARY_TEAL_DARK
          : CAMPUSDESK_TOKENS.PRIMARY_TEAL;
    }

    setColor(computeColor());

    let debounceId: ReturnType<typeof setTimeout> | null = null;
    const observer = new MutationObserver(() => {
      if (debounceId) clearTimeout(debounceId);
      debounceId = setTimeout(() => {
        setColor(computeColor());
      }, RECOMPUTE_DEBOUNCE_MS);
    });
    observer.observe(document.documentElement, {
      childList: true,
      subtree: true,
    });

    return () => {
      observer.disconnect();
      if (debounceId) clearTimeout(debounceId);
    };
  }, [resolvedTheme]);

  return (
    <NextTopLoader
      color={mounted ? color : CAMPUSDESK_TOKENS.PRIMARY_TEAL}
      showSpinner={false}
    />
  );
}
