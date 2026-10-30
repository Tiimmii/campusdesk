"use client";

import { useActionState, useEffect, useRef } from "react";
import { useRouter } from "next/navigation";

import { Badge } from "@/components/ui/badge";
import { FeedbackMessage } from "@/components/ui/feedback-message";
import { PendingButton } from "@/components/ui/pending-button";
import {
  archiveLevelCategory,
  createLevelCategory,
} from "@/features/academic-structure/actions";
import {
  initialAcademicStructureActionState,
  type AcademicStructureActionState,
} from "@/features/academic-structure/action-states";
import type { LevelCategoryRow } from "@/features/academic-structure/academic-structure-list-query";
import { ArchiveRecordButton } from "@/features/academic-structure/components/archive-record-button";

// A deliberately small, non-paginated panel (not a full admin table) - the
// number of level categories per tenant is expected to stay in the dozens at
// most. Renaming isn't supported (no update_academic_structure_row case for
// level_category), only create + archive, matching what was actually asked
// for: a lightweight way to add categories to pick from, not a full CRUD
// section like Departments.
export function LevelCategoryManager({
  tenantId,
  tenantSlug,
  categories,
}: {
  tenantId: string;
  tenantSlug: string;
  categories: LevelCategoryRow[];
}) {
  const router = useRouter();
  const formRef = useRef<HTMLFormElement>(null);
  const [createState, createFormAction] = useActionState(
    createLevelCategory,
    initialAcademicStructureActionState,
  );
  const previousCreateStateRef =
    useRef<AcademicStructureActionState>(createState);

  useEffect(() => {
    if (createState === previousCreateStateRef.current) return;
    previousCreateStateRef.current = createState;
    if (createState.ok) {
      formRef.current?.reset();
      router.refresh();
    }
  }, [createState, router]);

  const createError = createState.ok === false ? createState.error : null;

  return (
    <div className="space-y-3 rounded-lg border p-4">
      <div>
        <h3 className="text-sm font-semibold">Level categories</h3>
        <p className="text-sm text-muted-foreground">
          Group levels (e.g. Primary, Secondary) so you can select and filter by
          category below.
        </p>
      </div>

      {categories.length > 0 ? (
        <ul className="flex flex-wrap gap-2">
          {categories.map((category) => (
            <li
              className="flex items-center gap-2 rounded-full border px-3 py-1"
              key={category.id}
            >
              <span className="text-sm font-medium">{category.name}</span>
              {category.status === "archived" ? (
                <Badge variant="muted">Archived</Badge>
              ) : (
                <ArchiveRecordButton
                  action={archiveLevelCategory}
                  id={category.id}
                  onSuccess={() => router.refresh()}
                  tenantId={tenantId}
                  tenantSlug={tenantSlug}
                />
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">
          No categories yet — add one below.
        </p>
      )}

      <form
        action={createFormAction}
        className="flex flex-wrap items-end gap-2"
        ref={formRef}
      >
        <input name="tenantId" type="hidden" value={tenantId} />
        <input name="tenantSlug" type="hidden" value={tenantSlug} />
        <label className="grid gap-1 text-sm font-medium">
          New category
          <input
            className="h-9 rounded-md border border-input bg-background px-3 text-sm outline-none transition-colors placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring"
            name="name"
            placeholder="e.g. Primary"
            type="text"
          />
        </label>
        <PendingButton pendingLabel="Adding" size="sm">
          Add category
        </PendingButton>
      </form>
      {createError ? (
        <FeedbackMessage tone="error">{createError.message}</FeedbackMessage>
      ) : null}
    </div>
  );
}
