export const NAV_LINKS = [
  { href: "#day", label: "The day" },
  { href: "#schools", label: "Schools" },
  { href: "#exams", label: "Exams" },
  { href: "#roles", label: "Roles" },
];

export type DayStage = {
  id: string;
  time: string;
  module: string;
  line: string;
};

export const DAY_STAGES: DayStage[] = [
  {
    id: "admissions",
    time: "07:40",
    module: "Admissions",
    line: "Applications arrived overnight. Requirements are checked for you.",
  },
  {
    id: "attendance",
    time: "08:15",
    module: "Attendance",
    line: "The register is taken at the door, by scan or by tick.",
  },
  {
    id: "exams",
    time: "09:30",
    module: "Examinations",
    line: "A timed paper runs. Every answer is saved as it is given.",
  },
  {
    id: "finance",
    time: "11:45",
    module: "Finance",
    line: "A fee is paid. The balance and the receipt update together.",
  },
  {
    id: "broadcasts",
    time: "13:30",
    module: "Broadcasts",
    line: "Guardians hear about it from the school, not from the rumour.",
  },
  {
    id: "audit",
    time: "15:40",
    module: "Audit",
    line: "Every change above is on record, with who made it.",
  },
];

export type SampleSchool = {
  id: string;
  name: string;
  initials: string;
  color: string;
  face: "display" | "sans" | "figure";
  note: string;
};

export const SAMPLE_SCHOOLS: SampleSchool[] = [
  {
    id: "north",
    name: "Example Academy North",
    initials: "EA",
    color: "oklch(36% 0.09 200)",
    face: "display",
    note: "Teal, with the display face.",
  },
  {
    id: "east",
    name: "Example College East",
    initials: "EC",
    color: "oklch(40% 0.15 22)",
    face: "sans",
    note: "Maroon, with the plain text face.",
  },
  {
    id: "west",
    name: "Example School West",
    initials: "ES",
    color: "oklch(38% 0.12 295)",
    face: "figure",
    note: "Violet, with a technical face.",
  },
];

export const ROLES = [
  {
    id: "platform",
    name: "Platform staff",
    sees: "Which schools exist, who asked for access, and what each school has switched on.",
  },
  {
    id: "school",
    name: "School staff",
    sees: "Records, admissions, fees and results for their own school, only the modules they hold permission for.",
  },
  {
    id: "teachers",
    name: "Teachers",
    sees: "Their classes, their registers and the assessments they set and grade.",
  },
  {
    id: "students",
    name: "Students",
    sees: "Their attendance, their fees and the papers they have been assigned.",
  },
  {
    id: "guardians",
    name: "Guardians",
    sees: "The same for each child, and every broadcast the school sends.",
  },
];

export const EXAM_QUESTION = {
  prompt: "Which of these numbers is prime?",
  options: ["21", "27", "29", "33"],
};

export const PHOTOS = {
  morning: {
    src: "/photos/blazers-morning.jpg",
    width: 2000,
    height: 1335,
    alt: "Students in navy blazers walking across a school sports ground before lessons begin.",
    credit: "Bo Peng",
    page: "https://unsplash.com/photos/students-in-uniform-are-walking-near-a-sports-field-heg73qmI7wQ",
  },
  lesson: {
    src: "/photos/classroom-lesson.jpg",
    width: 1066,
    height: 1600,
    alt: "A pupil in a blue school uniform stands at her desk during a lesson, classmates seated beside her.",
    credit: "Sushanta Rokka",
    page: "https://unsplash.com/photos/children-in-a-classroom-wearing-school-uniforms-LYL31WBHynQ",
  },
  shadow: {
    src: "/photos/lesson-shadow.jpg",
    width: 1350,
    height: 1800,
    alt: "",
    credit: "Muhammed Nishal",
    page: "https://unsplash.com/photos/a-group-of-people-standing-in-front-of-a-white-board-x7ZD34QEQyM",
  },
};
