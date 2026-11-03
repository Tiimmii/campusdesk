import type {
  ToolDeclaration,
  ToolOutcome,
  ToolRunner,
} from "../ports/types.ts";
import { MODULE_FACTS, REQUEST_ACCESS_PATH } from "../content/modules.ts";

// The landing assistant's whole tool set: three read-only lookups over static
// text (AD-9). None of them can reach tenant data.
const DECLARATIONS: ToolDeclaration[] = [
  {
    name: "list_modules",
    description:
      "List the CampusDesk feature areas (admissions, attendance, examinations, fees, records, messages, roles).",
    parameters: { type: "object", properties: {} },
  },
  {
    name: "describe_module",
    description: "Describe one CampusDesk feature area in a sentence or two.",
    parameters: {
      type: "object",
      properties: {
        slug: {
          type: "string",
          enum: MODULE_FACTS.map((m) => m.slug),
          description: "The feature area to describe.",
        },
      },
      required: ["slug"],
    },
  },
  {
    name: "request_access_path",
    description:
      "How a school gets started with CampusDesk. Use when the visitor asks how to sign up, start, or get access.",
    parameters: { type: "object", properties: {} },
  },
];

export function createLandingTools(): ToolRunner {
  return {
    declarations: () => DECLARATIONS,
    async run(name, args): Promise<ToolOutcome> {
      if (name === "list_modules") {
        return {
          ok: true,
          data: MODULE_FACTS.map(({ slug, title }) => ({ slug, title })),
        };
      }
      if (name === "describe_module") {
        const found = MODULE_FACTS.find((m) => m.slug === args.slug);
        return found
          ? { ok: true, data: found }
          : { ok: false, error: "not_found" };
      }
      if (name === "request_access_path") {
        return {
          ok: true,
          data: {
            path: REQUEST_ACCESS_PATH,
            steps: [
              "Open the request access page and fill in the school's details.",
              "The CampusDesk team reviews the request and follows up.",
            ],
          },
          link: { href: REQUEST_ACCESS_PATH, label: "Request access" },
        };
      }
      return { ok: false, error: "not_found" };
    },
  };
}
