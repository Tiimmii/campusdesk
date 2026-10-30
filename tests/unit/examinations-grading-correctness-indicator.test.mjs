import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const read = (path) => fs.readFileSync(path, "utf8");
const form = read(
  "src/features/examinations/components/assessment-grading-form.tsx",
);

// User feedback: the grading page didn't make it clear whether a student
// got a question right, or which option they actually picked vs. the
// correct one - you had to cross-reference the highlighted "correct"
// option against a separate "Student's answer" text box. Fixed by (1) an
// explicit Correct/Incorrect badge for the three auto-gradable types, and
// (2) marking the student's own pick directly in the options list
// alongside the correct-answer marking, so a mismatch is visible without
// cross-referencing anything.

test("isAutoGradedCorrect compares answer to correctAnswer for single_choice/true_false directly, and multiple_choice via an order-independent set comparison, returning null for short_answer (nothing to auto-compare)", () => {
  const start = form.indexOf("function isAutoGradedCorrect(");
  const end = form.indexOf("\n}", start);
  const body = form.slice(start, end);
  assert(body.includes("question.answer === question.correctAnswer"));
  assert(body.includes("[...question.answer].sort()"));
  assert(body.includes("[...question.correctAnswer].sort()"));
  assert(body.includes("return null;"));
});

test("a Correct/Incorrect badge renders using the success/destructive variants, separate from the existing Auto-graded badge", () => {
  assert(
    form.includes("const autoGradedCorrect = isAutoGradedCorrect(question);"),
  );
  assert(
    form.includes('variant={autoGradedCorrect ? "success" : "destructive"}'),
  );
  assert(form.includes('{autoGradedCorrect ? "Correct" : "Incorrect"}'));
  assert(
    form.includes('<Badge variant="outline">Auto-graded</Badge>'),
    "the pre-existing Auto-graded badge must still be present alongside the new one",
  );
});

test("single_choice, multiple_choice, and true_false options all mark BOTH the correct answer and the student's own pick inline, not just the correct one - a mismatch must be visible without reading the separate answer box", () => {
  const singleStart = form.indexOf('{question.type === "single_choice" ? (');
  const multiStart = form.indexOf(
    ') : question.type === "multiple_choice" ? (',
  );
  const trueFalseStart = form.indexOf(') : question.type === "true_false" ? (');
  const trueFalseEnd = form.indexOf(") : null}", trueFalseStart);
  assert(singleStart !== -1 && multiStart !== -1 && trueFalseStart !== -1);
  const optionsBlock = form.slice(singleStart, trueFalseEnd);

  const isCorrectCount = (optionsBlock.match(/const isCorrect =/g) ?? [])
    .length;
  const isStudentPickCount = (
    optionsBlock.match(/const isStudentPick =/g) ?? []
  ).length;
  assert.equal(
    isCorrectCount,
    3,
    "all three renderable types (single_choice, multiple_choice, true_false) must compute isCorrect",
  );
  assert.equal(
    isStudentPickCount,
    3,
    "all three renderable types must also compute isStudentPick, not just isCorrect",
  );

  assert(multiStart > singleStart && trueFalseStart > multiStart);
  assert(optionsBlock.includes("(student picked this)"));
  assert(optionsBlock.includes("— correct answer"));
});

test("true_false is now rendered as a marked list (like single/multiple choice), not a single plain 'Correct answer: X' line - the student's own True/False pick must be visible inline too", () => {
  const start = form.indexOf(') : question.type === "true_false" ? (');
  const end = form.indexOf(") : null}", start);
  const body = form.slice(start, end);
  assert(
    !body.includes("Correct answer: {question.correctAnswer"),
    "the old plain-text-only rendering must be gone",
  );
  assert(body.includes("[true, false].map"));
  assert(body.includes("question.answer === value"));
});

test("the separate 'Student's answer' summary box is preserved (kept as a plain-language readout alongside the new inline marking, not removed)", () => {
  assert(form.includes("Student&rsquo;s answer"));
  assert(form.includes("{formatAnswer(question, question.answer)}"));
});
