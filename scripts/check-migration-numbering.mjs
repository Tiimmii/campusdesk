#!/usr/bin/env node
// Detects duplicate numeric prefixes in supabase/migrations/ filenames.
// Run before creating a new migration: npm run check:migrations
import { readdirSync } from "fs";
import { resolve, dirname } from "path";
import { fileURLToPath } from "url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const dir = resolve(root, "supabase/migrations");

let files;
try {
  files = readdirSync(dir).filter((f) => f.endsWith(".sql"));
} catch {
  console.error(`Migration directory not found: ${dir}`);
  process.exit(1);
}

const prefixes = files.map((f) => f.split("_")[0]);
const seen = new Set();
const dupes = new Set();
for (const p of prefixes) {
  if (seen.has(p)) dupes.add(p);
  seen.add(p);
}

if (dupes.size > 0) {
  console.error(
    `\nDuplicate migration prefixes found: ${[...dupes].join(", ")}\n`,
  );
  console.error("Resolve the collision before adding a new migration.\n");
  process.exit(1);
}

console.log(`Migration prefixes OK (${files.length} files, no duplicates).`);
