"use client";

import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { AccessCodeForm } from "@/features/examinations/components/access-code-form";
import { AdmissionsExamAccessCodeForm } from "@/features/admissions/components/admissions-exam-access-code-form";

// Both access-code forms are already fully self-resolving from just a
// code+PIN (neither needs an assessment/exam id upfront - see their own
// headers), so this only needs to pick which one renders - no shared
// state between tabs. Kept as a small dedicated component rather than
// inlining the tab markup into the landing page itself, since it bridges
// two feature domains (Examinations owns this page, Admissions owns the
// prospect form) and that seam is easier to see with its own file.
export function ExamLandingAccessTabs({
  tenantId,
  tenantSlug,
  admissionsModuleActive,
}: {
  tenantId: string;
  tenantSlug: string;
  admissionsModuleActive: boolean;
}) {
  if (!admissionsModuleActive) {
    return <AccessCodeForm tenantId={tenantId} tenantSlug={tenantSlug} />;
  }

  return (
    <Tabs defaultValue="student">
      <TabsList className="mb-4 grid w-full grid-cols-2">
        <TabsTrigger value="student">Student</TabsTrigger>
        <TabsTrigger value="prospect">Prospect</TabsTrigger>
      </TabsList>
      <TabsContent value="student">
        <AccessCodeForm tenantId={tenantId} tenantSlug={tenantSlug} />
      </TabsContent>
      <TabsContent value="prospect">
        <AdmissionsExamAccessCodeForm
          tenantId={tenantId}
          tenantSlug={tenantSlug}
        />
      </TabsContent>
    </Tabs>
  );
}
