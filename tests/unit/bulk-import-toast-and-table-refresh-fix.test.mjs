import { readFileSync } from "node:fs";
import path from "node:path";

const root = process.cwd();

function assert(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

function read(relativePath) {
  return readFileSync(path.join(root, relativePath), "utf8");
}

// Live feedback: (1) the bulk-import progress toast rendered with a
// transparent background, (2) the student/staff/prospect tables didn't
// pick up new rows after a bulk import finished even though the job card
// next to them updated fine.

// --- Toast transparency: --popover/--border are bare HSL triplets in this
// --- codebase (globals.css), consumed everywhere else via hsl(var(--x))
// --- (tailwind.config.ts). Sonner's CSS uses --normal-bg etc. directly as
// --- a color, so the unwrapped variable was an invalid color value the
// --- browser silently dropped. -------------------------------------------

const sonner = read("src/components/ui/sonner.tsx");

assert(
  sonner.includes('"--normal-bg": "hsl(var(--popover))"'),
  "sonner.tsx must wrap --popover in hsl(...) - the bare CSS variable is not a valid color value in this codebase's HSL-triplet convention",
);
assert(
  sonner.includes('"--normal-text": "hsl(var(--popover-foreground))"'),
  "sonner.tsx must wrap --popover-foreground in hsl(...)",
);
assert(
  sonner.includes('"--normal-border": "hsl(var(--border))"'),
  "sonner.tsx must wrap --border in hsl(...)",
);
assert(
  !sonner.includes('"--normal-bg": "var(--popover)"'),
  "sonner.tsx must not pass the bare --popover triplet straight through unwrapped",
);

// --- Table refresh: useState(initialList) only seeds once, so a fresh
// --- initialList prop from router.refresh() (fired by BulkImportPoller)
// --- was never picked up. Each list hook needs a resync effect gated on
// --- the user not having made their own filter/search/sort/page choice
// --- yet, so it doesn't clobber an active client-side view. -------------

const listHooks = [
  "src/features/records/components/use-student-list.ts",
  "src/features/records/components/use-staff-list.ts",
  "src/features/records/components/use-prospect-list.ts",
];

for (const hookPath of listHooks) {
  const source = read(hookPath);

  assert(
    source.includes("const hasInteractedRef = useRef(false);"),
    `${hookPath} must track whether the user has made an independent client-side choice`,
  );
  assert(
    /useEffect\(\(\) => \{\s*if \(hasInteractedRef\.current\) return;\s*setList\(initialList\);\s*\}, \[initialList\]\);/.test(
      source,
    ),
    `${hookPath} must resync list from a changed initialList prop while the user hasn't interacted yet`,
  );
  assert(
    source.includes("hasInteractedRef.current = true;"),
    `${hookPath} must mark the user as having interacted once they apply their own params, so the resync effect stops overriding their view`,
  );
}

console.log("Bulk import toast and table refresh fix verified.");
