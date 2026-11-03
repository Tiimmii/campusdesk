#!/usr/bin/env node

// Development and demo content for Northfield Academy: more students and
// staff, a student and a parent account, question banks with questions,
// exams (draft, awaiting approval, scheduled, open, completed) with student
// sittings and results, admission intakes with applicants, a month of
// registers, fee schedules and payments, messages and notifications.
//
// Run after seed-demo-school.mjs (npm run seed:demo does both). Safe to
// rerun: every section checks what already exists and fills only gaps.

import { createClient } from "@supabase/supabase-js";
import {
  ANON,
  SCHOOL_PASSWORD,
  SLUG,
  URL_,
  ensureMember,
  insertAll,
  must,
  opts,
  rng,
  svc,
} from "./demo-common.mjs";

const rand = rng(20261103);
const pick = (list) => list[Math.floor(rand() * list.length)];
const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
const iso = (d) => new Date(d).toISOString();
const now = Date.now();
const DAY = 24 * 60 * 60 * 1000;

const STUDENT_ACCOUNT = {
  first: "Chidi",
  last: "Adeyemi",
  admission: "NFA/26/001",
  email: "student@northfield.test",
};
const PARENT_ACCOUNT = {
  first: "Tayo",
  last: "Adeyemi",
  email: "guardian1@northfield.test",
};

// ---------------------------------------------------------------------------
// Question content. Every question is written out; nothing is generated.
// ---------------------------------------------------------------------------

const opt = (texts) => texts.map((text, i) => ({ id: "abcdef"[i], text }));
const sc = (prompt, texts, correct, difficulty = "easy", points) => ({
  type: "single_choice",
  prompt,
  options: opt(texts),
  correctAnswer: "abcdef"[correct],
  difficulty,
  points: points ?? { easy: 1, medium: 2, hard: 3 }[difficulty],
});
const mc = (prompt, texts, correct, difficulty = "medium", points = 3) => ({
  type: "multiple_choice",
  prompt,
  options: opt(texts),
  correctAnswer: correct.map((i) => "abcdef"[i]),
  difficulty,
  points,
});
const tf = (prompt, correctAnswer, difficulty = "easy", points = 1) => ({
  type: "true_false",
  prompt,
  correctAnswer,
  difficulty,
  points,
});
const sa = (prompt, samples, difficulty = "medium", points = 4) => ({
  type: "short_answer",
  prompt,
  samples,
  difficulty,
  points,
});

const BANKS = [
  {
    name: "Mathematics: number and algebra",
    subject: "Mathematics",
    level: "JSS 1",
    description: "Core number work and early algebra for the junior years.",
    questions: [
      sc("What is 7 × 8?", ["54", "56", "58", "64"], 1),
      sc("What is the value of 3² + 4²?", ["7", "12", "25", "49"], 2),
      sc("Solve for x: x + 9 = 15", ["4", "6", "24", "5"], 1),
      tf("A prime number has exactly two factors.", true),
      sc("What is 25% of 80?", ["15", "20", "25", "40"], 1, "medium"),
      mc("Which of these are factors of 12?", ["2", "5", "6", "8"], [0, 2]),
      sc(
        "The perimeter of a square with sides of 6 cm is",
        ["12 cm", "24 cm", "36 cm", "6 cm"],
        1,
      ),
      tf("The angles in a triangle add up to 180 degrees.", true),
      sa("Explain in one sentence how to find the area of a rectangle.", [
        "You multiply the length by the width.",
        "Length times breadth gives the area.",
        "Add the sides together and double it.",
      ]),
      sc("Simplify 2x + 3x", ["5x", "6x", "5x²", "x"], 0, "medium"),
      sc("What is the LCM of 4 and 6?", ["8", "12", "18", "24"], 1, "medium"),
      tf("0.5 is greater than 0.55.", false, "medium"),
      sa(
        "Show how you would work out three quarters of 24.",
        [
          "24 divided by 4 is 6, then 6 times 3 is 18.",
          "3/4 x 24 = 18.",
          "Half of 24 is 12 and a quarter is 6, so 18.",
        ],
        "hard",
        5,
      ),
    ],
  },
  {
    name: "English Language: grammar and comprehension",
    subject: "English Language",
    level: "JSS 1",
    description: "Grammar, vocabulary and short writing tasks.",
    questions: [
      sc(
        "Choose the correct word: She ___ to school every day.",
        ["go", "goes", "going", "gone"],
        1,
      ),
      sc(
        "A word that means the opposite of 'generous' is",
        ["kind", "stingy", "rich", "polite"],
        1,
        "medium",
      ),
      tf("'Quickly' is an adverb.", true),
      sc(
        "Which sentence is punctuated correctly?",
        [
          "Where are you going.",
          "Where are you going?",
          "where are you going?",
          "Where are you going,",
        ],
        1,
      ),
      mc(
        "Which of these are nouns?",
        ["Lagos", "run", "happiness", "quickly"],
        [0, 2],
      ),
      sc(
        "The plural of 'child' is",
        ["childs", "childes", "children", "childrens"],
        2,
      ),
      tf("A sentence must always begin with a capital letter.", true),
      sc(
        "'The sun smiled down on us' is an example of",
        ["simile", "personification", "metaphor", "hyperbole"],
        1,
        "medium",
      ),
      sa("In two sentences, describe your favourite place at school.", [
        "My favourite place is the library. It is quiet and I can read there.",
        "I like the football field because we play there after class.",
        "The art room is my favourite. We paint and the teacher is kind.",
      ]),
      sc(
        "Choose the correct spelling.",
        ["recieve", "receive", "receeve", "receve"],
        1,
      ),
      sa(
        "Write a short sentence using the word 'because'.",
        [
          "I was late because the bus broke down.",
          "She smiled because she passed her test.",
          "I stayed home because it rained.",
        ],
        "easy",
        3,
      ),
      tf("An adjective describes a verb.", false, "medium"),
    ],
  },
  {
    name: "Physics: motion and forces",
    subject: "Physics",
    level: "SS 2",
    description: "Kinematics and Newton's laws for senior classes.",
    questions: [
      sc(
        "The SI unit of force is the",
        ["joule", "newton", "watt", "pascal"],
        1,
      ),
      sc(
        "Speed is distance divided by",
        ["mass", "time", "acceleration", "force"],
        1,
      ),
      tf(
        "An object at rest stays at rest unless an unbalanced force acts on it.",
        true,
      ),
      sc(
        "Acceleration is the rate of change of",
        ["distance", "velocity", "mass", "energy"],
        1,
        "medium",
      ),
      mc(
        "Which of these are vector quantities?",
        ["velocity", "speed", "force", "mass"],
        [0, 2],
        "hard",
        4,
      ),
      sc(
        "A car moving at 20 m/s for 5 s covers",
        ["4 m", "25 m", "100 m", "100 s"],
        2,
        "medium",
      ),
      tf("Mass and weight are the same thing.", false, "medium"),
      sc(
        "Newton's second law is",
        ["F = ma", "E = mc²", "V = IR", "P = F/A"],
        0,
      ),
      sa(
        "Why does a passenger lurch forward when a bus brakes suddenly?",
        [
          "Because of inertia, the body keeps moving forward while the bus slows.",
          "The passenger is pushed by the brakes.",
          "Inertia: the body wants to keep its motion.",
        ],
        "hard",
        5,
      ),
      sc("The unit of power is the", ["watt", "newton", "joule", "hertz"], 0),
      sc(
        "Gravitational acceleration near Earth is about",
        ["1 m/s²", "9.8 m/s²", "98 m/s²", "0.98 m/s²"],
        1,
      ),
      tf("Friction always helps motion.", false, "medium"),
    ],
  },
  {
    name: "Biology: cells and photosynthesis",
    subject: "Biology",
    level: "SS 1",
    description: "Cell structure and the basics of photosynthesis.",
    questions: [
      sc(
        "The basic unit of life is the",
        ["tissue", "cell", "organ", "atom"],
        1,
      ),
      sc(
        "Which organelle releases energy for the cell?",
        ["nucleus", "mitochondrion", "ribosome", "vacuole"],
        1,
        "medium",
      ),
      tf("Plant cells have a cell wall.", true),
      sc(
        "Which part controls the activities of the cell?",
        ["cytoplasm", "nucleus", "membrane", "cell wall"],
        1,
      ),
      mc(
        "Which are found in plant cells but not animal cells?",
        ["chloroplast", "cell wall", "nucleus", "cell membrane"],
        [0, 1],
      ),
      sc(
        "Photosynthesis takes place mainly in the",
        ["roots", "leaves", "stem", "flowers"],
        1,
      ),
      tf("All living things are made of cells.", true),
      sc(
        "The green pigment in plants is called",
        ["melanin", "chlorophyll", "haemoglobin", "keratin"],
        1,
      ),
      sa("State one difference between a plant cell and an animal cell.", [
        "A plant cell has a cell wall and an animal cell does not.",
        "Plant cells have chloroplasts.",
        "Animal cells are bigger.",
      ]),
      sc(
        "Which gas do plants take in for photosynthesis?",
        ["oxygen", "nitrogen", "carbon dioxide", "hydrogen"],
        2,
        "medium",
      ),
      tf("Bacteria are multicellular.", false, "medium"),
      sc(
        "The jelly-like substance inside a cell is the",
        ["cytoplasm", "nucleus", "cell wall", "vacuole"],
        0,
      ),
    ],
  },
  {
    name: "Economics: demand and supply",
    subject: "Economics",
    level: "SS 1",
    description: "Scarcity, choice and how markets set prices.",
    questions: [
      sc(
        "Scarcity means",
        [
          "unlimited resources",
          "limited resources against unlimited wants",
          "having no money",
          "a surplus of goods",
        ],
        1,
      ),
      sc(
        "When price rises and nothing else changes, quantity demanded usually",
        ["rises", "falls", "stays the same", "doubles"],
        1,
      ),
      tf("Demand for a normal good rises when incomes rise.", true),
      sc(
        "The opportunity cost of a choice is",
        [
          "its price",
          "the next best alternative given up",
          "the profit made",
          "the tax paid",
        ],
        1,
        "medium",
      ),
      mc(
        "Which are factors of production?",
        ["land", "labour", "rumour", "capital"],
        [0, 1, 3],
      ),
      sc(
        "A market with a single seller is a",
        ["oligopoly", "monopoly", "duopoly", "perfect market"],
        1,
      ),
      tf("Inflation is a fall in the general price level.", false, "medium"),
      sc(
        "Supply curves usually slope",
        ["downward", "upward", "horizontally", "vertically"],
        1,
      ),
      sa("Give an example of an opportunity cost a student faces.", [
        "Studying for a test means giving up time to play football.",
        "Spending pocket money on snacks means not saving it.",
        "Going to a party instead of revising.",
      ]),
      sc(
        "GDP measures",
        [
          "a country's total output",
          "a person's wealth",
          "imports only",
          "tax collected",
        ],
        0,
        "medium",
      ),
      tf(
        "Demand and quantity demanded mean exactly the same thing.",
        false,
        "hard",
        2,
      ),
    ],
  },
  {
    name: "Literature: prose, poetry and drama",
    subject: "Literature",
    level: "SS 3",
    description: "Genres, devices and reading for the final year.",
    questions: [
      sc(
        "A poem of fourteen lines is a",
        ["haiku", "sonnet", "limerick", "ode"],
        1,
      ),
      sc(
        "The main character of a story is the",
        ["antagonist", "protagonist", "narrator", "chorus"],
        1,
      ),
      tf("A metaphor uses 'like' or 'as'.", false, "medium"),
      sc(
        "The time and place of a story are its",
        ["plot", "theme", "setting", "tone"],
        2,
      ),
      mc(
        "Which are literary genres?",
        ["drama", "prose", "poetry", "arithmetic"],
        [0, 1, 2],
      ),
      sa(
        "In your own words, what is the theme of a story you have read this term?",
        [
          "The theme is that honesty matters even when it is hard.",
          "It is about friendship surviving hard times.",
          "Family and sacrifice.",
        ],
        "hard",
        5,
      ),
      sc(
        "Repetition of consonant sounds is called",
        ["assonance", "alliteration", "rhyme", "irony"],
        1,
        "medium",
      ),
      tf("A tragedy usually ends unhappily.", true),
      sc(
        "A character who opposes the hero is the",
        ["protagonist", "antagonist", "narrator", "poet"],
        1,
      ),
      sc(
        "'Raining cats and dogs' is an example of",
        ["an idiom", "a simile", "a proverb", "a riddle"],
        0,
        "medium",
      ),
    ],
  },
];

// ---------------------------------------------------------------------------
// People
// ---------------------------------------------------------------------------

const GIRLS = [
  "Amaka",
  "Sade",
  "Ngozi",
  "Zainab",
  "Funke",
  "Halima",
  "Chioma",
  "Tola",
  "Aisha",
  "Yetunde",
  "Ifeoma",
  "Blessing",
  "Folake",
  "Ruth",
  "Hauwa",
  "Kemi",
  "Nneka",
  "Titi",
];
const BOYS = [
  "Chidi",
  "Bola",
  "Emeka",
  "Ibrahim",
  "Kunle",
  "Obinna",
  "Femi",
  "Segun",
  "Tobi",
  "Uche",
  "Musa",
  "David",
  "Yusuf",
  "Daniel",
  "Seyi",
  "Ikenna",
  "Gbenga",
  "Tunji",
];
const SURNAMES = [
  "Adeyemi",
  "Eze",
  "Balogun",
  "Okafor",
  "Musa",
  "Nwosu",
  "Lawal",
  "Ogunleye",
  "Bello",
  "Umeh",
  "Afolabi",
  "Danjuma",
  "Ibekwe",
  "Salami",
  "Oyelaran",
  "Chukwu",
];
const GUARDIAN_FATHERS = [
  "Tayo",
  "Emeka",
  "Segun",
  "Ibrahim",
  "Chinedu",
  "Kola",
  "Yakubu",
  "Dele",
  "Obiora",
  "Musa",
  "Femi",
  "Gbenga",
];
const GUARDIAN_MOTHERS = [
  "Ebele",
  "Funmi",
  "Hadiza",
  "Ngozi",
  "Titilayo",
  "Bukola",
  "Amina",
  "Chiamaka",
  "Yetunde",
  "Folasade",
  "Kemi",
  "Adaora",
];

async function loadSchool() {
  const tenant = must(
    "tenant",
    await svc.from("tenants").select("id").eq("slug", SLUG).single(),
  );
  const tenantId = tenant.id;
  const byName = (rows) => Object.fromEntries(rows.map((r) => [r.name, r.id]));
  const levels = byName(
    must(
      "levels",
      await svc
        .from("academic_levels")
        .select("id, name")
        .eq("tenant_id", tenantId),
    ),
  );
  const departments = byName(
    must(
      "departments",
      await svc
        .from("departments")
        .select("id, name")
        .eq("tenant_id", tenantId),
    ),
  );
  const subjects = byName(
    must(
      "subjects",
      await svc.from("subjects").select("id, name").eq("tenant_id", tenantId),
    ),
  );
  const session = must(
    "session",
    await svc
      .from("academic_sessions")
      .select("id")
      .eq("tenant_id", tenantId)
      .eq("name", "2026/2027")
      .single(),
  );
  const term = must(
    "term",
    await svc
      .from("academic_terms")
      .select("id")
      .eq("tenant_id", tenantId)
      .eq("sequence", 1)
      .single(),
  );
  const profile = async (email) =>
    must(
      `profile ${email}`,
      await svc.from("user_profiles").select("id").eq("email", email).single(),
    ).id;
  return {
    tenantId,
    levels,
    departments,
    subjects,
    sessionId: session.id,
    termId: term.id,
    adminProfileId: await profile("admin@northfield.test"),
    teacherProfileId: await profile("teacher@northfield.test"),
  };
}

async function seedStaff(ctx) {
  const { tenantId, departments } = ctx;
  const people = [
    [
      "hod@northfield.test",
      "Ngozi",
      "Umeh",
      "hod",
      "Head of Sciences",
      "Sciences",
      "active",
    ],
    [
      "teacher2@northfield.test",
      "Femi",
      "Afolabi",
      "teacher",
      "English Language teacher",
      "Arts",
      "active",
    ],
    [
      "teacher3@northfield.test",
      "Halima",
      "Danjuma",
      "teacher",
      "Economics teacher",
      "Commercial",
      "active",
    ],
    [
      "teacher4@northfield.test",
      "Segun",
      "Ibekwe",
      "teacher",
      "Physics teacher",
      "Sciences",
      "on_leave",
    ],
    [
      "admissions@northfield.test",
      "Kemi",
      "Salami",
      "admissions_officer",
      "Admissions officer",
      "Arts",
      "active",
    ],
    [
      "counsellor@northfield.test",
      "Yusuf",
      "Bello",
      "guidance_counselor",
      "Guidance counsellor",
      "Arts",
      "active",
    ],
  ];
  for (const [email, first, last, roleSlug, title, dept, status] of people) {
    const { membershipId } = await ensureMember({
      tenantId,
      email,
      first,
      last,
      roleSlug,
    });
    const have = must(
      "staff lookup",
      await svc
        .from("staff")
        .select("id")
        .eq("membership_id", membershipId)
        .maybeSingle(),
    );
    if (have) continue;
    must(
      "staff",
      await svc.from("staff").insert({
        tenant_id: tenantId,
        membership_id: membershipId,
        job_title: title,
        department_id: departments[dept],
        employment_status: status,
        hire_date: `20${21 + Math.floor(rand() * 4)}-0${1 + Math.floor(rand() * 9)}-1${Math.floor(rand() * 9)}`,
      }),
    );
  }
}

async function seedStudents(ctx) {
  const { tenantId, levels, departments } = ctx;
  const levelNames = ["JSS 1", "JSS 2", "JSS 3", "SS 1", "SS 2", "SS 3"];
  const deptIds = Object.values(departments);

  const existing = must(
    "students",
    await svc.from("students").select("id").eq("tenant_id", tenantId),
  );
  const TARGET = 60;
  if (existing.length < TARGET) {
    const rows = [];
    for (let i = existing.length; i < TARGET; i += 1) {
      const girl = i % 2 === 1;
      rows.push({
        tenant_id: tenantId,
        admission_number: `NFA/26/${String(i + 1).padStart(3, "0")}`,
        first_name: girl
          ? GIRLS[(i * 5) % GIRLS.length]
          : BOYS[(i * 7) % BOYS.length],
        last_name: SURNAMES[(i * 11 + 3) % SURNAMES.length],
        gender: girl ? "female" : "male",
        date_of_birth: `${2009 + (i % 7)}-${String((i % 11) + 1).padStart(2, "0")}-${String((i % 27) + 1).padStart(2, "0")}`,
        academic_level_id: levels[levelNames[i % 6]],
        department_id: deptIds[i % 3],
        status: "active",
      });
    }
    await insertAll("students", rows);
  }

  // Real parent names in place of the first seed's "Mr"/"Mrs" placeholders.
  const placeholders = must(
    "placeholder guardians",
    await svc
      .from("guardians")
      .select("id, first_name")
      .eq("tenant_id", tenantId)
      .in("first_name", ["Mr", "Mrs"])
      .order("created_at"),
  );
  for (const [i, g] of placeholders.entries()) {
    const first =
      g.first_name === "Mr"
        ? GUARDIAN_FATHERS[i % GUARDIAN_FATHERS.length]
        : GUARDIAN_MOTHERS[i % GUARDIAN_MOTHERS.length];
    must(
      "guardian rename",
      await svc.from("guardians").update({ first_name: first }).eq("id", g.id),
    );
  }

  // Guardians for the new students (every second one, sibling-free).
  const students = must(
    "students again",
    await svc
      .from("students")
      .select("id, last_name, admission_number")
      .eq("tenant_id", tenantId)
      .order("admission_number"),
  );
  const linked = new Set(
    must(
      "links",
      await svc
        .from("student_guardians")
        .select("student_id")
        .eq("tenant_id", tenantId),
    ).map((r) => r.student_id),
  );
  const unlinked = students.filter((s, i) => !linked.has(s.id) && i % 2 === 0);
  if (unlinked.length) {
    const guardians = await insertAll(
      "guardians",
      unlinked.map((s, i) => ({
        tenant_id: tenantId,
        first_name:
          i % 2
            ? GUARDIAN_MOTHERS[(i + 4) % GUARDIAN_MOTHERS.length]
            : GUARDIAN_FATHERS[(i + 4) % GUARDIAN_FATHERS.length],
        last_name: s.last_name,
        email: `parent${s.admission_number.slice(-3)}@northfield.test`,
        phone: `+2348055${String(100000 + i * 37).slice(0, 6)}`,
        status: "active",
      })),
      "id",
    );
    await insertAll(
      "student_guardians",
      guardians.map((g, i) => ({
        tenant_id: tenantId,
        student_id: unlinked[i].id,
        guardian_id: g.id,
        relationship_label: i % 2 ? "Mother" : "Father",
        is_primary_contact: true,
      })),
    );
  }
}

async function seedAccounts(ctx) {
  const { tenantId } = ctx;

  const student = must(
    "demo student",
    await svc
      .from("students")
      .select("id")
      .eq("tenant_id", tenantId)
      .eq("admission_number", STUDENT_ACCOUNT.admission)
      .single(),
  );
  const haveStudentAccount = must(
    "student account lookup",
    await svc
      .from("student_accounts")
      .select("id")
      .eq("student_id", student.id)
      .maybeSingle(),
  );
  if (!haveStudentAccount) {
    const m = await ensureMember({
      tenantId,
      email: STUDENT_ACCOUNT.email,
      first: STUDENT_ACCOUNT.first,
      last: STUDENT_ACCOUNT.last,
      roleSlug: "student",
    });
    must(
      "student account",
      await svc.from("student_accounts").insert({
        tenant_id: tenantId,
        student_id: student.id,
        user_profile_id: m.profileId,
        membership_id: m.membershipId,
      }),
    );
  }

  const guardian = must(
    "demo guardian",
    await svc
      .from("guardians")
      .select("id")
      .eq("tenant_id", tenantId)
      .eq("email", PARENT_ACCOUNT.email)
      .single(),
  );
  must(
    "demo guardian name",
    await svc
      .from("guardians")
      .update({
        first_name: PARENT_ACCOUNT.first,
        last_name: PARENT_ACCOUNT.last,
      })
      .eq("id", guardian.id),
  );
  const haveGuardianAccount = must(
    "guardian account lookup",
    await svc
      .from("guardian_accounts")
      .select("id")
      .eq("guardian_id", guardian.id)
      .maybeSingle(),
  );
  if (!haveGuardianAccount) {
    const m = await ensureMember({
      tenantId,
      email: PARENT_ACCOUNT.email,
      first: PARENT_ACCOUNT.first,
      last: PARENT_ACCOUNT.last,
      roleSlug: "parent_guardian",
    });
    must(
      "guardian account",
      await svc.from("guardian_accounts").insert({
        tenant_id: tenantId,
        guardian_id: guardian.id,
        user_profile_id: m.profileId,
        membership_id: m.membershipId,
      }),
    );
  }

  // A sibling, so the parent has two children to look after.
  const sibling = must(
    "sibling",
    await svc
      .from("students")
      .select("id")
      .eq("tenant_id", tenantId)
      .eq("admission_number", "NFA/26/009")
      .single(),
  );
  const link = must(
    "sibling link lookup",
    await svc
      .from("student_guardians")
      .select("id")
      .eq("student_id", sibling.id)
      .eq("guardian_id", guardian.id)
      .maybeSingle(),
  );
  if (!link) {
    // The seed linked the sibling to some other guardian; the parent account
    // becomes the primary contact for both children.
    await svc.from("student_guardians").delete().eq("student_id", sibling.id);
    must(
      "sibling link",
      await svc.from("student_guardians").insert({
        tenant_id: tenantId,
        student_id: sibling.id,
        guardian_id: guardian.id,
        relationship_label: "Father",
        is_primary_contact: true,
      }),
    );
  }
}

// ---------------------------------------------------------------------------
// Examinations
// ---------------------------------------------------------------------------

async function seedBanks(ctx) {
  const { tenantId, subjects, levels, teacherProfileId } = ctx;
  const have = must(
    "banks",
    await svc
      .from("question_banks")
      .select("id")
      .eq("tenant_id", tenantId)
      .limit(1),
  );
  if (have.length) return;

  for (const bank of BANKS) {
    const row = must(
      `bank ${bank.name}`,
      await svc
        .from("question_banks")
        .insert({
          tenant_id: tenantId,
          name: bank.name,
          description: bank.description,
          subject_id: subjects[bank.subject],
          academic_level_id: levels[bank.level],
          status: "active",
          created_by_profile_id: teacherProfileId,
        })
        .select("id")
        .single(),
    );
    await insertAll(
      "questions",
      bank.questions.map((q) => ({
        tenant_id: tenantId,
        question_bank_id: row.id,
        type: q.type,
        prompt: q.prompt,
        options: q.options ?? null,
        correct_answer: q.correctAnswer ?? null,
        points: q.points,
        difficulty: q.difficulty,
        status: "active",
        created_by_profile_id: teacherProfileId,
      })),
    );
  }
}

const EXAMS = [
  {
    title: "JSS 1 Mathematics, first term test",
    bank: 0,
    questions: 10,
    level: "JSS 1",
    minutes: 40,
    status: "completed",
    window: [-22, -18],
    published: -14,
    sittings: "graded",
  },
  {
    title: "JSS 1 English Language, mid-term quiz",
    bank: 1,
    questions: 10,
    level: "JSS 1",
    minutes: 30,
    status: "active",
    window: [-3, 27],
    sittings: "pending",
    skipAccount: true,
  },
  {
    title: "JSS 2 English Language, grammar test",
    bank: 1,
    questions: 12,
    level: "JSS 2",
    minutes: 45,
    status: "completed",
    window: [-15, -11],
    sittings: "graded",
  },
  {
    title: "JSS 3 English Language, comprehension test",
    bank: 1,
    questions: 8,
    level: "JSS 3",
    minutes: 35,
    status: "completed",
    window: [-20, -16],
    published: -12,
    sittings: "graded",
  },
  {
    title: "JSS 3 Mathematics, algebra revision",
    bank: 0,
    questions: 9,
    level: "JSS 3",
    minutes: 40,
    status: "draft",
    review: "pending_review",
  },
  {
    title: "SS 1 Biology, cells and photosynthesis",
    bank: 3,
    questions: 10,
    level: "SS 1",
    minutes: 40,
    status: "scheduled",
    review: "approved",
    window: [13, 17],
  },
  {
    title: "SS 1 Economics, demand and supply",
    bank: 4,
    questions: 8,
    level: "SS 1",
    minutes: 35,
    status: "draft",
    review: "not_submitted",
  },
  {
    title: "SS 2 Physics, motion and forces",
    bank: 2,
    questions: 12,
    level: "SS 2",
    minutes: 50,
    status: "completed",
    window: [-29, -25],
    published: -20,
    sittings: "graded",
  },
  {
    title: "SS 3 Literature, prose and poetry",
    bank: 5,
    questions: 8,
    level: "SS 3",
    minutes: 40,
    status: "draft",
    review: "changes_requested",
    notes: "Add two more questions on drama before approving.",
  },
];

async function seedExams(ctx) {
  const { tenantId, levels, teacherProfileId } = ctx;
  const have = must(
    "assessments",
    await svc
      .from("assessments")
      .select("id")
      .eq("tenant_id", tenantId)
      .limit(1),
  );
  if (have.length) return;

  const banks = must(
    "banks",
    await svc
      .from("question_banks")
      .select("id, name, subject_id")
      .eq("tenant_id", tenantId)
      .order("created_at"),
  );
  // Banks were inserted in BANKS order.
  const orderedBanks = BANKS.map((b) => banks.find((x) => x.name === b.name));

  const students = must(
    "students",
    await svc
      .from("students")
      .select("id, academic_level_id, admission_number")
      .eq("tenant_id", tenantId)
      .eq("status", "active"),
  );
  const demoStudent = students.find(
    (s) => s.admission_number === STUDENT_ACCOUNT.admission,
  );
  const ability = new Map(students.map((s) => [s.id, 0.4 + rand() * 0.55]));

  for (const exam of EXAMS) {
    const bank = orderedBanks[exam.bank];
    const bankDef = BANKS[exam.bank];
    const questions = must(
      "bank questions",
      await svc
        .from("questions")
        .select("id, type, prompt, options, correct_answer, points, difficulty")
        .eq("question_bank_id", bank.id)
        .order("created_at"),
    );
    // Insert order preserves BANKS order only by created_at ties; restore it
    // by prompt so samples line up.
    const defByPrompt = new Map(bankDef.questions.map((q) => [q.prompt, q]));
    const chosen = bankDef.questions
      .slice(0, exam.questions)
      .map((def) => questions.find((q) => q.prompt === def.prompt));

    const totalPoints = chosen.reduce((sum, q) => sum + Number(q.points), 0);
    const opens = exam.window ? now + exam.window[0] * DAY : null;
    const closes = exam.window ? now + exam.window[1] * DAY : null;
    const assessment = must(
      `assessment ${exam.title}`,
      await svc
        .from("assessments")
        .insert({
          tenant_id: tenantId,
          title: exam.title,
          subject_id: bank.subject_id,
          academic_level_id: levels[exam.level],
          duration_minutes: exam.minutes,
          status: exam.status,
          review_status: exam.review ?? "approved",
          review_notes: exam.notes ?? null,
          scheduled_opens_at: opens
            ? iso(opens + 9 * 60 * 60 * 1000 - (opens % DAY))
            : null,
          scheduled_closes_at: closes
            ? iso(closes + 17 * 60 * 60 * 1000 - (closes % DAY))
            : null,
          passing_score: Math.round(totalPoints * 0.5),
          results_published_at: exam.published
            ? iso(now + exam.published * DAY)
            : null,
          randomize_questions: exam.bank % 2 === 0,
          randomize_options: true,
          enable_proctoring: false,
          reveal_results_immediately: false,
          access_code_only: false,
          created_by_profile_id: teacherProfileId,
        })
        .select("id, scheduled_opens_at, scheduled_closes_at")
        .single(),
    );

    const aqRows = await insertAll(
      "assessment_questions",
      chosen.map((q, i) => ({
        tenant_id: tenantId,
        assessment_id: assessment.id,
        question_id: q.id,
        sequence: i + 1,
      })),
      "id, question_id, sequence",
    );

    if (!exam.sittings) continue;

    const cohort = students.filter(
      (s) =>
        s.academic_level_id === levels[exam.level] &&
        !(exam.skipAccount && s.id === demoStudent?.id),
    );
    // For the open quiz only some of the cohort has sat it so far.
    const sitting = exam.sittings === "pending" ? cohort.slice(0, 6) : cohort;

    const opensMs = new Date(assessment.scheduled_opens_at).getTime();
    const closesMs = Math.min(
      new Date(assessment.scheduled_closes_at).getTime(),
      now - 60 * 60 * 1000,
    );

    const sessionRows = sitting.map((s) => {
      const submitted = opensMs + rand() * (closesMs - opensMs);
      const started =
        submitted - exam.minutes * (0.55 + rand() * 0.4) * 60 * 1000;
      return {
        tenant_id: tenantId,
        assessment_id: assessment.id,
        student_id: s.id,
        entry_method: "authenticated",
        status: "submitted",
        started_at: iso(started),
        submitted_at: iso(submitted),
        last_seen_at: iso(submitted),
        expected_ends_at: iso(started + exam.minutes * 60 * 1000),
        grading_status: "not_graded",
        attempt_number: 1,
      };
    });
    const sessions = await insertAll(
      "assessment_sessions",
      sessionRows,
      "id, student_id",
    );

    const sqRows = [];
    const answerRows = [];
    const totals = new Map();

    for (const session of sessions) {
      let total = 0;
      let manualPending = false;
      const a = ability.get(session.student_id);
      for (const [index, aq] of aqRows.entries()) {
        const q = chosen.find((c) => c.id === aq.question_id);
        const def = defByPrompt.get(q.prompt);
        const optionIds = (q.options ?? []).map((o) => o.id);
        sqRows.push({
          tenant_id: tenantId,
          session_id: session.id,
          assessment_question_id: aq.id,
          sequence: index + 1,
          option_order: optionIds.length
            ? [...optionIds].sort(() => rand() - 0.5)
            : null,
        });

        const pCorrect = clamp(
          a +
            (q.difficulty === "hard"
              ? -0.2
              : q.difficulty === "easy"
                ? 0.1
                : 0),
          0.1,
          0.97,
        );
        const correct = rand() < pCorrect;
        const points = Number(q.points);
        let answer;
        let score = null;
        let feedback = null;

        if (q.type === "single_choice") {
          answer = correct
            ? q.correct_answer
            : pick(optionIds.filter((id) => id !== q.correct_answer));
          score = correct ? points : 0;
        } else if (q.type === "multiple_choice") {
          const right = q.correct_answer;
          const wrong = optionIds.filter((id) => !right.includes(id));
          answer = correct ? right : [right[0], pick(wrong)];
          score = correct ? points : 0;
        } else if (q.type === "true_false") {
          answer = correct ? q.correct_answer : !q.correct_answer;
          score = correct ? points : 0;
        } else {
          answer = pick(def.samples);
          if (exam.sittings === "graded") {
            score = Math.round(points * clamp(a - 0.1 + rand() * 0.35, 0.2, 1));
            feedback =
              score >= points * 0.7
                ? "Clear and correct. Well done."
                : "Partly right. Add the reason for full marks.";
          } else {
            manualPending = true;
          }
        }
        if (score !== null) total += score;
        answerRows.push({
          tenant_id: tenantId,
          session_id: session.id,
          assessment_question_id: aq.id,
          question_type: q.type,
          question_prompt: q.prompt,
          question_options: q.options ?? null,
          answer,
          answered_at: iso(now - 20 * DAY + index * 60 * 1000),
          score,
          feedback,
          graded_at: score !== null && feedback ? iso(now - 10 * DAY) : null,
        });
      }
      totals.set(session.id, { total, manualPending });
    }

    await insertAll("assessment_session_questions", sqRows);
    await insertAll("assessment_session_answers", answerRows);
    for (const [sessionId, { total, manualPending }] of totals) {
      must(
        "session totals",
        await svc
          .from("assessment_sessions")
          .update({
            total_score: total,
            grading_status: manualPending ? "partially_graded" : "graded",
          })
          .eq("id", sessionId),
      );
    }
  }
}

// ---------------------------------------------------------------------------
// Admissions
// ---------------------------------------------------------------------------

const APPLICANT_FIRST = [
  "Amara",
  "Chinedu",
  "Temi",
  "Ayo",
  "Nkechi",
  "Ola",
  "Rasheed",
  "Bisi",
  "Ifeanyi",
  "Damilola",
  "Maryam",
  "Kelechi",
  "Tolu",
  "Hassan",
  "Joy",
  "Ejike",
  "Simi",
  "Abdul",
  "Oluchi",
  "Dare",
  "Sola",
  "Ugo",
  "Fatima",
  "Kayode",
  "Adaobi",
  "Idris",
];
const APPLICANT_LAST = [
  "Obi",
  "Okeke",
  "Adebisi",
  "Yusuf",
  "Eweka",
  "Idowu",
  "Sani",
  "Nnamdi",
  "Ajayi",
  "Mohammed",
  "Onu",
  "Fashola",
  "Garba",
  "Ilori",
  "Chika",
];
const WHY = [
  "I want to study in a school that takes science seriously and has a good library.",
  "My older sister attended Northfield and loved the teachers.",
  "I enjoy football and want a school with a strong sports programme and good grades.",
  "I like the way the school teaches mathematics and I want to become an engineer.",
  "My parents moved to the area and Northfield is the best school close to home.",
  "I want to join the debate club and improve my English.",
];
const SUBJECTS_LIKED = [
  "Mathematics and Physics",
  "English and Literature",
  "Biology and Chemistry",
  "Economics and Government",
  "Art and Music",
  "Computer studies and Mathematics",
];

async function seedAdmissions(ctx) {
  const { tenantId, levels, sessionId, termId, adminProfileId } = ctx;
  const have = must(
    "periods",
    await svc
      .from("admission_periods")
      .select("id")
      .eq("tenant_id", tenantId)
      .limit(1),
  );
  if (have.length) return;

  const periodRows = [
    {
      title: "2027 September intake",
      slug: "2027-september-intake",
      status: "open",
      opens_at: iso(now - 33 * DAY),
      closes_at: iso(now + 42 * DAY),
    },
    {
      title: "2026 January intake",
      slug: "2026-january-intake",
      status: "closed",
      opens_at: iso(now - 300 * DAY),
      closes_at: iso(now - 260 * DAY),
    },
    {
      title: "2027 January intake",
      slug: "2027-january-intake",
      status: "scheduled",
      opens_at: iso(now + 58 * DAY),
      closes_at: iso(now + 110 * DAY),
    },
  ].map((p) => ({
    ...p,
    tenant_id: tenantId,
    created_by: adminProfileId,
    updated_by: adminProfileId,
  }));
  const periods = await insertAll("admission_periods", periodRows, "id, slug");
  const open = periods.find((p) => p.slug === "2027-september-intake");
  const closed = periods.find((p) => p.slug === "2026-january-intake");

  const reqs = [];
  for (const period of [open, closed]) {
    reqs.push(
      {
        kind: "field",
        field_key: "email",
        label: "Email address",
        is_required: true,
      },
      {
        kind: "field",
        field_key: "phone",
        label: "Phone number",
        is_required: true,
      },
      {
        kind: "field",
        field_key: "date_of_birth",
        label: "Date of birth",
        is_required: true,
      },
      {
        kind: "question",
        label: "Why would you like to join Northfield Academy?",
        helper_text: "A few sentences is plenty.",
        is_required: true,
      },
      {
        kind: "question",
        label: "Which subjects do you enjoy most?",
        is_required: true,
      },
      {
        kind: "document",
        label: "Last school report",
        helper_text: "A photo or PDF of the most recent report card.",
        is_required: false,
      },
    );
    reqs.slice(-6).forEach((r, i) => {
      r.tenant_id = tenantId;
      r.admission_period_id = period.id;
      r.sequence = i + 1;
      r.status = "active";
    });
  }
  const requirements = await insertAll(
    "admissions_requirements",
    reqs,
    "id, label, admission_period_id",
  );

  const statusPlan = [
    ...Array(2).fill("inquiry"),
    ...Array(7).fill("applied"),
    ...Array(5).fill("under_review"),
    ...Array(3).fill("accepted"),
    ...Array(2).fill("waitlisted"),
    ...Array(1).fill("rejected"),
  ];
  const closedPlan = [
    "accepted",
    "accepted",
    "accepted",
    "rejected",
    "waitlisted",
    "accepted",
  ];
  const prospectRows = [];
  let n = 0;
  for (const [periodId, plan] of [
    [open.id, statusPlan],
    [closed.id, closedPlan],
  ]) {
    for (const status of plan) {
      const first = APPLICANT_FIRST[n % APPLICANT_FIRST.length];
      const last = APPLICANT_LAST[(n * 7 + 2) % APPLICANT_LAST.length];
      prospectRows.push({
        tenant_id: tenantId,
        first_name: first,
        last_name: last,
        email: `${first.toLowerCase()}.${last.toLowerCase()}${n}@applicants.test`,
        phone: `+2348122${String(200000 + n * 311).slice(0, 6)}`,
        date_of_birth: `${2013 + (n % 4)}-${String((n % 11) + 1).padStart(2, "0")}-${String((n % 26) + 1).padStart(2, "0")}`,
        status,
        eligibility_status:
          status === "inquiry" || status === "applied"
            ? "pending"
            : status === "rejected"
              ? "ineligible"
              : "eligible",
        admission_period_id: periodId,
        // The review list only shows applications that arrived through the
        // public form, which stamps this marker. Inquiries are plain records.
        source_metadata:
          status === "inquiry"
            ? {}
            : {
                route: "/api/public-admissions",
                admission_period_id: periodId,
              },
        created_at: iso(now - (1 + ((n * 2) % 30)) * DAY),
      });
      n += 1;
    }
  }
  const prospects = await insertAll(
    "prospects",
    prospectRows,
    "id, status, admission_period_id",
  );

  const answers = [];
  for (const [i, p] of prospects.entries()) {
    if (p.status === "inquiry") continue;
    const periodReqs = requirements.filter(
      (r) => r.admission_period_id === p.admission_period_id,
    );
    const why = periodReqs.find((r) => r.label.startsWith("Why"));
    const liked = periodReqs.find((r) => r.label.startsWith("Which"));
    answers.push({
      tenant_id: tenantId,
      prospect_id: p.id,
      requirement_id: why.id,
      kind: "question",
      value: WHY[i % WHY.length],
      admission_period_id: p.admission_period_id,
    });
    // Every fourth applied application stops short, so some are incomplete.
    if (!(p.status === "applied" && i % 4 === 0)) {
      answers.push({
        tenant_id: tenantId,
        prospect_id: p.id,
        requirement_id: liked.id,
        kind: "question",
        value: SUBJECTS_LIKED[i % SUBJECTS_LIKED.length],
        admission_period_id: p.admission_period_id,
      });
    }
  }
  await insertAll("admissions_application_answers", answers);

  const sat = prospects.filter((p) =>
    ["under_review", "accepted", "waitlisted", "rejected"].includes(p.status),
  );
  await insertAll(
    "admissions_assessments",
    sat.map((p, i) => {
      const score = Math.round(35 + rand() * 60);
      return {
        tenant_id: tenantId,
        prospect_id: p.id,
        academic_session_id: sessionId,
        academic_term_id: termId,
        academic_level_id: levels[["JSS 1", "JSS 2", "SS 1"][i % 3]],
        title: "Entrance assessment",
        scheduled_at: iso(now - (5 + (i % 12)) * DAY),
        status: "completed",
        score,
        maximum_score: 100,
        source: "manual",
        created_by_profile_id: adminProfileId,
        updated_by_profile_id: adminProfileId,
        admission_period_id: p.admission_period_id,
      };
    }),
  );

  // Some applicants have a guardian on file.
  const withGuardian = prospects.filter((_, i) => i % 3 === 0).slice(0, 9);
  const guardians = await insertAll(
    "guardians",
    withGuardian.map((_, i) => ({
      tenant_id: tenantId,
      first_name: GUARDIAN_FATHERS[(i + 2) % GUARDIAN_FATHERS.length],
      last_name: APPLICANT_LAST[(i * 3) % APPLICANT_LAST.length],
      email: `applicant.parent${i + 1}@applicants.test`,
      phone: `+2348099${String(300000 + i * 71).slice(0, 6)}`,
      status: "active",
    })),
    "id",
  );
  await insertAll(
    "prospect_guardians",
    guardians.map((g, i) => ({
      tenant_id: tenantId,
      prospect_id: withGuardian[i].id,
      guardian_id: g.id,
      relationship_label: i % 2 ? "Mother" : "Father",
      is_primary_contact: true,
    })),
  );
}

// ---------------------------------------------------------------------------
// Attendance
// ---------------------------------------------------------------------------

async function seedAttendance(ctx) {
  const { tenantId, levels, subjects, teacherProfileId } = ctx;
  const have = must(
    "attendance",
    await svc
      .from("attendance_sessions")
      .select("id")
      .eq("tenant_id", tenantId)
      .limit(1),
  );
  if (have.length) return;

  const students = must(
    "students",
    await svc
      .from("students")
      .select("id, academic_level_id")
      .eq("tenant_id", tenantId)
      .eq("status", "active"),
  );
  const habit = new Map(students.map((s) => [s.id, 0.8 + rand() * 0.19]));

  const days = [];
  for (
    let d = new Date("2026-09-28T00:00:00Z");
    d.getTime() < now - DAY / 2;
    d = new Date(d.getTime() + DAY)
  ) {
    if (d.getUTCDay() !== 0 && d.getUTCDay() !== 6)
      days.push(d.toISOString().slice(0, 10));
  }

  const slots = [];
  for (const levelId of Object.values(levels)) {
    for (const date of days) {
      slots.push({
        tenant_id: tenantId,
        subject_id: subjects["Mathematics"],
        academic_level_id: levelId,
        session_date: date,
        created_by_profile_id: teacherProfileId,
      });
    }
  }
  const sessions = await insertAll(
    "attendance_sessions",
    slots,
    "id, academic_level_id",
  );

  const records = [];
  for (const session of sessions) {
    for (const student of students.filter(
      (s) => s.academic_level_id === session.academic_level_id,
    )) {
      const r = rand();
      const h = habit.get(student.id);
      records.push({
        tenant_id: tenantId,
        attendance_session_id: session.id,
        student_id: student.id,
        status: r < h ? "present" : r < h + (1 - h) * 0.45 ? "late" : "absent",
        method: "manual",
        recorded_by_profile_id: teacherProfileId,
      });
    }
  }
  await insertAll("attendance_records", records);

  const setting = must(
    "visibility lookup",
    await svc
      .from("attendance_parent_visibility_settings")
      .select("id")
      .eq("tenant_id", tenantId)
      .maybeSingle(),
  );
  if (setting) {
    must(
      "visibility update",
      await svc
        .from("attendance_parent_visibility_settings")
        .update({ enabled: true })
        .eq("id", setting.id),
    );
  } else {
    must(
      "visibility insert",
      await svc
        .from("attendance_parent_visibility_settings")
        .insert({ tenant_id: tenantId, enabled: true }),
    );
  }
}

// ---------------------------------------------------------------------------
// Finance
// ---------------------------------------------------------------------------

async function seedFinance(ctx) {
  const { tenantId, levels, sessionId, termId } = ctx;
  const cats = must(
    "fee categories",
    await svc
      .from("fee_categories")
      .select("id, name")
      .eq("tenant_id", tenantId),
  );
  if (!cats.some((c) => c.name === "Uniform")) {
    const extra = [
      ["Uniform", "School uniform and sports kit", 35000],
      ["Textbooks", "Textbooks and workbooks", 25000],
    ];
    for (const [name, description, amount] of extra) {
      const fee = must(
        `fee category ${name}`,
        await svc
          .from("fee_categories")
          .insert({ tenant_id: tenantId, name, description })
          .select("id")
          .single(),
      );
      await insertAll(
        "fee_structures",
        Object.entries(levels).map(([levelName, levelId]) => ({
          tenant_id: tenantId,
          fee_category_id: fee.id,
          name: `${levelName} ${name.toLowerCase()}`,
          amount,
          academic_session_id: sessionId,
          academic_term_id: termId,
          academic_level_id: levelId,
        })),
      );
      must(
        `payment category ${name}`,
        await svc
          .from("payment_categories")
          .insert({ tenant_id: tenantId, name, description }),
      );
    }
  }

  const { count } = await svc
    .from("payments")
    .select("id", { count: "exact", head: true })
    .eq("tenant_id", tenantId);
  if ((count ?? 0) >= 20) return;

  const accountant = createClient(URL_, ANON, opts);
  must(
    "accountant sign-in",
    await accountant.auth.signInWithPassword({
      email: "accounts@northfield.test",
      password: SCHOOL_PASSWORD,
    }),
  );
  const payCats = Object.fromEntries(
    must(
      "payment categories",
      await svc
        .from("payment_categories")
        .select("id, name")
        .eq("tenant_id", tenantId),
    ).map((c) => [c.name, c.id]),
  );
  const structures = must(
    "structures",
    await svc
      .from("fee_structures")
      .select("amount, academic_level_id, name")
      .eq("tenant_id", tenantId),
  );
  const students = must(
    "students",
    await svc
      .from("students")
      .select("id, academic_level_id, admission_number")
      .eq("tenant_id", tenantId)
      .order("admission_number"),
  );

  // The first six already have a demo payment from the first seed.
  for (const [i, student] of students.slice(6).entries()) {
    const r = rand();
    // Kunle (NFA/26/009) is the parent's second child and is part-paid.
    const fraction =
      student.admission_number === "NFA/26/009"
        ? 0.6
        : r < 0.3
          ? 1
          : r < 0.72
            ? 0.3 + rand() * 0.5
            : 0;
    if (fraction === 0) continue;
    const mine = structures.filter(
      (s) => s.academic_level_id === student.academic_level_id,
    );
    const tuition = Number(
      mine.find((s) => s.name.endsWith("tuition"))?.amount ?? 120000,
    );
    const uniform = Number(
      mine.find((s) => s.name.endsWith("uniform"))?.amount ?? 35000,
    );
    const books = Number(
      mine.find((s) => s.name.endsWith("textbooks"))?.amount ?? 25000,
    );
    const lines =
      fraction === 1
        ? [
            ["Tuition", tuition],
            ["Uniform", uniform],
            ["Textbooks", books],
          ]
        : [["Tuition", Math.round((tuition * fraction) / 1000) * 1000]];
    for (const [name, amount] of lines) {
      const day = String(10 + ((i * 3) % 18)).padStart(2, "0");
      const res = await accountant.rpc("record_payment", {
        p_tenant_id: tenantId,
        p_tenant_slug: SLUG,
        p_idempotency_key: crypto.randomUUID(),
        p_payload: {
          student_id: student.id,
          payment_category_id: payCats[name],
          amount,
          payment_date: `2026-10-${day}`,
          reference: `NFA-${name.slice(0, 3).toUpperCase()}-${2000 + i}`,
          note: fraction === 1 ? "Paid in full" : "Part payment",
        },
      });
      if (res.error) console.warn("record_payment skipped:", res.error.message);
    }
  }
}

// ---------------------------------------------------------------------------
// Messages and notifications
// ---------------------------------------------------------------------------

async function seedMessages(ctx) {
  const { tenantId, adminProfileId } = ctx;
  const have = must(
    "broadcasts",
    await svc
      .from("broadcasts")
      .select("id")
      .eq("tenant_id", tenantId)
      .limit(1),
  );
  if (have.length) return;

  const guardians = must(
    "guardians",
    await svc
      .from("guardians")
      .select("id, first_name, last_name, email")
      .eq("tenant_id", tenantId)
      .not("email", "is", null)
      .limit(40),
  );

  must(
    "credit grant",
    await svc.from("broadcast_credit_ledger").insert({
      tenant_id: tenantId,
      entry_type: "grant",
      amount: 500,
      granted_by_profile_id: adminProfileId,
      note: "Demo credits",
      idempotency_key: crypto.randomUUID(),
    }),
  );

  const messages = [
    {
      subject: "Mid-term break and resumption",
      body: "Dear parents and guardians, mid-term break runs from Friday 20 November. Classes resume on Monday 23 November at 8:00. Please make sure all outstanding fees are settled before resumption.",
      audience: "All parents and guardians",
      take: 40,
      daysAgo: 12,
    },
    {
      subject: "Parent and teacher meeting",
      body: "We will hold the first-term parent and teacher meeting on Saturday 28 November from 10:00 in the main hall. Report cards will be shared on the day.",
      audience: "All parents and guardians",
      take: 40,
      daysAgo: 5,
    },
    {
      subject: "Entrance assessment results",
      body: "Results of the entrance assessment for the 2027 September intake have been sent to each applicant's guardian. Please check your email for your child's outcome.",
      audience: "Applicant guardians",
      take: 9,
      daysAgo: 2,
    },
  ];

  for (const m of messages) {
    const recipients = guardians.slice(0, m.take);
    const b = must(
      "broadcast",
      await svc
        .from("broadcasts")
        .insert({
          tenant_id: tenantId,
          sent_by_profile_id: adminProfileId,
          subject: m.subject,
          body: m.body,
          audience_label: m.audience,
          recipient_count: recipients.length,
          credits_spent: recipients.length,
          status: "sent",
          idempotency_key: crypto.randomUUID(),
          created_at: iso(now - m.daysAgo * DAY),
        })
        .select("id")
        .single(),
    );
    await insertAll(
      "broadcast_recipients",
      recipients.map((g) => ({
        broadcast_id: b.id,
        tenant_id: tenantId,
        recipient_type: "guardian",
        recipient_id: g.id,
        email: g.email,
        display_name: `${g.first_name} ${g.last_name}`,
        send_status: "sent",
        sent_at: iso(now - m.daysAgo * DAY),
      })),
    );
    must(
      "credit spend",
      await svc.from("broadcast_credit_ledger").insert({
        tenant_id: tenantId,
        entry_type: "spend",
        amount: -recipients.length,
        granted_by_profile_id: adminProfileId,
        note: m.subject,
        idempotency_key: crypto.randomUUID(),
      }),
    );
  }
}

async function seedNotifications(ctx) {
  const { tenantId, adminProfileId, teacherProfileId } = ctx;
  const have = must(
    "notifications",
    await svc
      .from("notifications")
      .select("id")
      .eq("tenant_id", tenantId)
      .eq("title", "Scripts are waiting")
      .limit(1),
  );
  if (have.length) return;

  const profile = async (email) =>
    must(
      `profile ${email}`,
      await svc.from("user_profiles").select("id").eq("email", email).single(),
    ).id;
  const studentId = await profile(STUDENT_ACCOUNT.email);
  const parentId = await profile(PARENT_ACCOUNT.email);
  const base = `/${SLUG}`;
  const rows = [
    [
      adminProfileId,
      "examination",
      "Scripts are waiting",
      "Six English Language scripts have been submitted and are waiting for marking.",
      `${base}/examinations/assessments`,
      1,
    ],
    [
      adminProfileId,
      "admissions",
      "New applications",
      "Seven applications for the 2027 September intake need a decision.",
      `${base}/admissions/applications`,
      2,
    ],
    [
      adminProfileId,
      "payment",
      "Payment recorded",
      "A tuition payment was recorded for a JSS 2 student.",
      `${base}/finance`,
      3,
    ],
    [
      adminProfileId,
      "role_approval",
      "Assessment sent for approval",
      "JSS 3 Mathematics, algebra revision is waiting for your approval.",
      `${base}/approvals`,
      1,
    ],
    [
      teacherProfileId,
      "examination",
      "Scripts are waiting",
      "Six English Language scripts have been submitted and are waiting for marking.",
      `${base}/examinations/assessments`,
      1,
    ],
    [
      teacherProfileId,
      "attendance",
      "Register not taken",
      "JSS 3 Mathematics has no register for today yet.",
      `${base}/attendance`,
      0,
    ],
    [
      studentId,
      "examination",
      "Your result is out",
      "Your JSS 1 Mathematics, first term test result is ready to view.",
      `${base}/examinations/results`,
      14,
    ],
    [
      studentId,
      "examination",
      "A quiz is open",
      "JSS 1 English Language, mid-term quiz is open until the end of the month.",
      `${base}/examinations/my-assessments`,
      3,
    ],
    [
      parentId,
      "payment",
      "Payment received",
      "We received a tuition payment for your child.",
      `${base}/my-fees`,
      6,
    ],
    [
      parentId,
      "announcement",
      "Mid-term break and resumption",
      "Mid-term break runs from Friday 20 November. Classes resume on Monday 23 November.",
      `${base}`,
      12,
    ],
  ].map(([recipient, category, title, body, action, daysAgo], i) => ({
    tenant_id: tenantId,
    recipient_profile_id: recipient,
    category,
    title,
    body,
    action_url: action,
    read_at: i % 4 === 3 ? iso(now - DAY) : null,
    created_at: iso(now - daysAgo * DAY - i * 60 * 1000),
  }));
  await insertAll("notifications", rows);
}

async function main() {
  const ctx = await loadSchool();
  const steps = [
    ["staff", seedStaff],
    ["students and guardians", seedStudents],
    ["student and parent accounts", seedAccounts],
    ["question banks", seedBanks],
    ["exams and results", seedExams],
    ["admissions", seedAdmissions],
    ["attendance", seedAttendance],
    ["finance", seedFinance],
    ["messages", seedMessages],
    ["notifications", seedNotifications],
  ];
  for (const [label, run] of steps) {
    process.stdout.write(`Seeding ${label}... `);
    await run(ctx);
    console.log("done");
  }

  console.log("\nDemo school ready at /" + SLUG);
  console.log(`  School administrator  admin@northfield.test`);
  console.log(`  Teacher               teacher@northfield.test`);
  console.log(`  Parent                ${PARENT_ACCOUNT.email}`);
  console.log(`  Student               ${STUDENT_ACCOUNT.email}`);
  console.log(`  Password for all      ${SCHOOL_PASSWORD}`);
}

main().catch((e) => {
  console.error("Seed failed:", e.message);
  process.exit(1);
});
