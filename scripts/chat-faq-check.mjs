// Checks the landing assistant's retrieval against a fixed list of questions
// (PRD success metric: at least 80 percent grounded in the right chunk).
// Needs the knowledge base loaded: npm run chat:knowledge. Local database only
// unless SEED_ALLOW_REMOTE=1.
import { svc } from "./demo-common.mjs";

const MIN_RANK = 0.15; // keep in step with adapters/fts-retriever.ts

// [question, chunk slugs any one of which counts as grounded]
const FAQ = [
  ["What is CampusDesk?", ["what-campusdesk-is"]],
  ["Who is CampusDesk for?", ["who-it-is-for", "what-campusdesk-is"]],
  ["Can parents see their children's results?", ["what-parents-see"]],
  ["How do I get my school on CampusDesk?", ["how-to-get-started"]],
  ["How do I request access?", ["how-to-get-started"]],
  ["Does it support online payments?", ["fees-and-balances"]],
  ["How are fees tracked?", ["fees-and-balances"]],
  [
    "What happens if a student loses internet during an exam?",
    ["taking-an-exam"],
  ],
  [
    "Can students take exams online?",
    ["taking-an-exam", "question-banks-and-exams"],
  ],
  ["Who marks the exam scripts?", ["marking-and-results", "marking-queue"]],
  ["When can students see their results?", ["marking-and-results"]],
  ["How does attendance work?", ["attendance"]],
  ["Can we take attendance with QR codes?", ["attendance"]],
  ["How do admissions work?", ["admissions"]],
  ["Do applicants sit an entrance exam?", ["entrance-exams"]],
  ["Can I send messages to parents?", ["messages-and-notifications"]],
  ["Can we customise roles and permissions?", ["roles-and-permissions"]],
  ["Is each school's data separate?", ["keeping-schools-separate"]],
  ["Is there an audit log?", ["audit-logs"]],
  ["Can a parent apply to a school here?", ["applying-to-a-school"]],
  ["How much does it cost?", ["pricing-and-cost"]],
  ["Can I see a demo?", ["sample-data-and-the-demo"]],
  ["Can each school have its own branding?", ["branding-for-each-school"]],
  ["What is the Today page?", ["today-the-daily-queue"]],
];
// Questions the bot must NOT ground in anything.
const OFF_TOPIC = [
  "what is the weather in lagos",
  "write me a poem about cats",
  "who won the football match",
];

let hit = 0;
for (const [question, expected] of FAQ) {
  const { data, error } = await svc.rpc("chat_search_knowledge", {
    p_query: question,
    p_limit: 3,
    p_min_rank: MIN_RANK,
  });
  if (error) throw new Error(error.message);
  const slugs = (data ?? []).map((r) => r.slug);
  const ok = expected.some((s) => slugs.includes(s));
  if (ok) hit += 1;
  console.log(
    `${ok ? "PASS" : "FAIL"}  ${question}  ->  ${slugs.join(", ") || "(nothing)"}`,
  );
}
let clean = 0;
for (const question of OFF_TOPIC) {
  const { data } = await svc.rpc("chat_search_knowledge", {
    p_query: question,
    p_limit: 3,
    p_min_rank: MIN_RANK,
  });
  const none = (data ?? []).length === 0;
  if (none) clean += 1;
  console.log(
    `${none ? "PASS" : "FAIL"}  (off topic) ${question}  ->  ${(data ?? []).map((r) => r.slug).join(", ") || "(nothing)"}`,
  );
}
const rate = hit / FAQ.length;
console.log(
  `\nGrounded ${hit}/${FAQ.length} (${Math.round(rate * 100)}%); off-topic clean ${clean}/${OFF_TOPIC.length}`,
);
process.exit(rate >= 0.8 && clean === OFF_TOPIC.length ? 0 : 1);
