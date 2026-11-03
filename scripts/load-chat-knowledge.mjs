// Loads content/chat-knowledge/*.md into chat_knowledge_chunks (AD-7).
// Each "## Heading" section becomes one chunk. Safe to rerun: chunks are
// upserted by slug and chunks whose heading was removed are deleted.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { svc, must } from "./demo-common.mjs";

const DIR = "content/chat-knowledge";
const slugify = (s) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

const chunks = [];
for (const file of readdirSync(DIR).filter((f) => f.endsWith(".md"))) {
  const text = readFileSync(join(DIR, file), "utf8");
  for (const section of text.split(/^## /m).slice(1)) {
    const [heading, ...rest] = section.split("\n");
    const body = rest.join("\n").trim();
    const words = body.split(/\s+/).length;
    if (words > 250) throw new Error(`${file}: "${heading}" is ${words} words (max 250)`);
    chunks.push({ slug: slugify(heading), title: heading.trim(), body });
  }
}

const slugs = new Set();
for (const c of chunks) {
  if (slugs.has(c.slug)) throw new Error(`duplicate chunk slug ${c.slug}`);
  slugs.add(c.slug);
}

must(
  "upsert chunks",
  await svc.from("chat_knowledge_chunks").upsert(chunks, { onConflict: "slug" }),
);
const existing = must(
  "list chunks",
  await svc.from("chat_knowledge_chunks").select("slug"),
);
const stale = existing.map((r) => r.slug).filter((s) => !slugs.has(s));
if (stale.length) {
  must(
    "delete stale",
    await svc.from("chat_knowledge_chunks").delete().in("slug", stale),
  );
}
console.log(`Loaded ${chunks.length} knowledge chunks (${stale.length} removed).`);
