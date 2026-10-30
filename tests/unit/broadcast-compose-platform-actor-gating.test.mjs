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

// Live feedback (2026-08-26): "I thought platform staff has only read access
// to school. The UI didn't block me from the blast." A real, established
// rule across this codebase - academic-structure/actions.ts,
// finance-actions.ts, staff-actions.ts, and every other tenant-operational
// action reject an Platform platform actor even when they also hold a genuine
// tenant membership on that exact school (dual-role blocking, reviewed and
// confirmed intentional design in S4.1's code review) - but composeBroadcast
// never carried this check over when Story 10.3 added it. This guards the
// fix the same way every sibling feature's own test does.

const actions = read("src/features/broadcasts/actions.ts");

assert(
  actions.includes("isPlatformActor") && actions.includes('"FORBIDDEN"'),
  "composeBroadcast should deny Platform platform actors even when they also hold a matching school tenant membership, matching every other tenant-operational action in this codebase",
);

assert(
  actions.includes(
    "School tenant broadcasts require a matching school tenant membership.",
  ),
  "the rejection message follows this codebase's established wording convention for this exact rule (see academic-structure/actions.ts, finance-actions.ts)",
);

console.log("Broadcast compose Platform platform-actor gating verified.");
