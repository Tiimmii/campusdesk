// Static product facts for the landing assistant's tools (AD-9). Nothing here
// touches the database, and every line matches content/chat-knowledge.

export interface ModuleFact {
  slug: string;
  title: string;
  summary: string;
}

export const REQUEST_ACCESS_PATH = "/request-access";

export const MODULE_FACTS: ModuleFact[] = [
  {
    slug: "admissions",
    title: "Admissions",
    summary:
      "Public application pages, admission intakes with their own requirements, optional online entrance exams, and applicant stages the school reviews.",
  },
  {
    slug: "attendance",
    title: "Attendance",
    summary:
      "Registers taken by teachers for their classes, a history of attendance, optional QR or device capture, and optional visibility for parents.",
  },
  {
    slug: "examinations",
    title: "Examinations",
    summary:
      "Question banks and timed exams with approval, autosave and recovery for students, a marking queue for teachers, and results that stay hidden until published.",
  },
  {
    slug: "finance",
    title: "Fees and payments",
    summary:
      "Fee categories and structures, student balances, recorded and online payments through Paystack, receipts and finance summaries.",
  },
  {
    slug: "records",
    title: "Student and staff records",
    summary:
      "Records for students, staff and guardians with bulk import, academic structure, and links between students and their guardians.",
  },
  {
    slug: "messaging",
    title: "Messages and notifications",
    summary:
      "Broadcasts to groups such as a class's parents, in-app notifications, and branded emails sent with the school's name.",
  },
  {
    slug: "roles",
    title: "Roles and access",
    summary:
      "Built-in and custom roles with fine-grained permissions, enforced in the database, so people only see what their role allows.",
  },
];
