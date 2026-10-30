import Link from "next/link";

import { cn } from "@/lib/utils";
import { ACADEMIC_STRUCTURE_SECTIONS } from "@/features/academic-structure/constants";
import { academicStructureSectionHref } from "@/features/academic-structure/filters";
import type { AcademicStructureSection } from "@/features/academic-structure/constants";

export function AcademicStructureNav({
  tenantSlug,
  activeSection,
  sections = ACADEMIC_STRUCTURE_SECTIONS,
}: {
  tenantSlug: string;
  activeSection: AcademicStructureSection;
  // Story 3.6 - an enrollment-only actor (no academic_structure.read/
  // .manage) passes a restricted list (just "subjects") so the nav never
  // advertises sections they can't actually open.
  sections?: readonly { key: AcademicStructureSection; label: string }[];
}) {
  return (
    <nav
      aria-label="Academic structure sections"
      className="flex flex-wrap gap-2 rounded-lg border bg-card p-2 shadow-sm"
    >
      {sections.map((section) => {
        const isActive = section.key === activeSection;

        return (
          <Link
            aria-current={isActive ? "page" : undefined}
            className={cn(
              "rounded-md px-3 py-2 text-sm font-medium transition-colors",
              isActive
                ? "bg-primary text-primary-foreground"
                : "text-muted-foreground hover:bg-muted hover:text-foreground",
            )}
            href={academicStructureSectionHref(tenantSlug, section.key)}
            key={section.key}
          >
            {section.label}
          </Link>
        );
      })}
    </nav>
  );
}
