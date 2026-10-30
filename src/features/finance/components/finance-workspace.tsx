"use client";

import { useState } from "react";
import Link from "next/link";

import { AdminRowActions } from "@/components/admin/admin-row-actions";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { CategoryManager } from "@/features/finance/components/category-manager";
import { FeeCategoryPaymentPlans } from "@/features/finance/components/fee-category-payment-plans";
import {
  FeeStructureArchiveDialog,
  FeeStructureCreateDialog,
  FeeStructureDeleteDialog,
  FeeStructureEditDialog,
} from "@/features/finance/components/fee-structure-dialogs";
import { FEE_STRUCTURE_STATUS_LABELS } from "@/features/finance/finance-constants";
import { formatAmount } from "@/features/finance/format-amount";
import {
  archiveFeeCategory,
  archivePaymentCategory,
  createFeeCategory,
  createPaymentCategory,
  deleteFeeCategory,
  deletePaymentCategory,
  updateFeeCategory,
  updatePaymentCategory,
} from "@/features/finance/finance-actions";
import type {
  FeeStructureRow,
  FinanceAcademicOptions,
  FinanceCategoryRow,
} from "@/features/finance/finance-queries";
import { useFinanceLists } from "@/features/finance/components/use-finance-lists";

function scopeSummary(feeStructure: FeeStructureRow) {
  const parts = [
    feeStructure.academicSessionName,
    feeStructure.academicTermName,
    feeStructure.academicLevelName,
    feeStructure.departmentName,
  ].filter(Boolean);
  return parts.length ? parts.join(" · ") : "Tenant-wide";
}

export function FinanceWorkspace({
  tenantId,
  tenantSlug,
  feeCategories: initialFeeCategories,
  paymentCategories: initialPaymentCategories,
  feeStructures: initialFeeStructures,
  academicOptions,
  canManage,
  canReadBalances,
  onlinePaymentActive,
}: {
  tenantId: string;
  tenantSlug: string;
  feeCategories: FinanceCategoryRow[];
  paymentCategories: FinanceCategoryRow[];
  feeStructures: FeeStructureRow[];
  academicOptions: FinanceAcademicOptions;
  canManage: boolean;
  canReadBalances: boolean;
  // Story 11.3, Scope Decision #5: only true once the tenant's Paystack
  // subaccount is verified - do not show the virtual "Online Payment"
  // row implying online payment is already live before it actually is
  // (same visibility rule as the dashboard's synthetic categorySummary
  // row, 000146's own get_finance_dashboard_summary forward-fix).
  onlinePaymentActive: boolean;
}) {
  const {
    feeCategories,
    paymentCategories,
    feeStructures,
    refetchFeeCategories,
    refetchPaymentCategories,
    refetchFeeStructures,
  } = useFinanceLists({
    tenantId,
    initialFeeCategories,
    initialPaymentCategories,
    initialFeeStructures,
  });
  const [createStructureOpen, setCreateStructureOpen] = useState(false);
  const [editTarget, setEditTarget] = useState<FeeStructureRow | null>(null);
  const [archiveTarget, setArchiveTarget] = useState<FeeStructureRow | null>(
    null,
  );
  const [deleteTarget, setDeleteTarget] = useState<FeeStructureRow | null>(
    null,
  );

  return (
    <section className="mx-auto w-full max-w-6xl space-y-8 px-6 py-10 lg:px-8">
      <div className="space-y-2">
        <Link
          className="text-sm font-medium text-muted-foreground underline-offset-4 hover:underline"
          href={`/${tenantSlug}/finance`}
        >
          ← Finance
        </Link>
        <p className="text-sm font-semibold uppercase tracking-normal text-primary">
          Finance
        </p>
        <h1 className="text-3xl font-semibold tracking-normal">
          Fee configuration
        </h1>
        <p className="max-w-3xl text-sm leading-6 text-muted-foreground">
          Configure what fees are for, how payments are made, and the chargeable
          amounts students are billed. Balance calculation, payment recording,
          and receipts build on this configuration in later stories.
        </p>
      </div>

      {canReadBalances ? (
        <Link
          className="block rounded-lg border p-4 transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          href={`/${tenantSlug}/finance/balances`}
        >
          <h2 className="font-semibold">Student balances</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            View fees owed per student, derived from these fee structures.
          </p>
        </Link>
      ) : null}

      <CategoryManager
        actions={{
          create: createFeeCategory,
          update: updateFeeCategory,
          archive: archiveFeeCategory,
          delete: deleteFeeCategory,
        }}
        canManage={canManage}
        categories={feeCategories}
        description="What a fee is for, e.g. Tuition or Transport."
        kind="fee"
        onMutated={refetchFeeCategories}
        tenantId={tenantId}
        tenantSlug={tenantSlug}
        title="Fee categories"
      />

      <FeeCategoryPaymentPlans
        canManage={canManage}
        feeCategories={feeCategories}
        tenantId={tenantId}
        tenantSlug={tenantSlug}
      />

      <CategoryManager
        actions={{
          create: createPaymentCategory,
          update: updatePaymentCategory,
          archive: archivePaymentCategory,
          delete: deletePaymentCategory,
        }}
        canManage={canManage}
        categories={paymentCategories}
        description="How your staff record offline payments — Cash, Bank Transfer, etc. Online payments are confirmed automatically and shown below, but aren't managed here."
        kind="payment"
        onMutated={refetchPaymentCategories}
        tenantId={tenantId}
        tenantSlug={tenantSlug}
        title="Manual payment categories"
        virtualRows={
          onlinePaymentActive
            ? [
                {
                  id: "paystack-online",
                  name: "Online Payments",
                  description:
                    "Payments confirmed automatically. Not editable here.",
                },
              ]
            : []
        }
      />

      <div className="rounded-lg border">
        <div className="flex flex-col justify-between gap-2 border-b p-4 sm:flex-row sm:items-center">
          <div>
            <h2 className="font-semibold">Fee structures</h2>
            <p className="text-sm text-muted-foreground">
              Chargeable amounts, optionally scoped to an academic session,
              term, level, or department.
            </p>
          </div>
          {canManage ? (
            <Button onClick={() => setCreateStructureOpen(true)} type="button">
              Add fee structure
            </Button>
          ) : null}
        </div>

        {feeStructures.length === 0 ? (
          <div className="p-8 text-center text-sm text-muted-foreground">
            No fee structures yet.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Name</TableHead>
                  <TableHead>Category</TableHead>
                  <TableHead>Amount</TableHead>
                  <TableHead>Scope</TableHead>
                  <TableHead>Status</TableHead>
                  {canManage ? <TableHead>Actions</TableHead> : null}
                </TableRow>
              </TableHeader>
              <TableBody>
                {feeStructures.map((feeStructure) => (
                  <TableRow key={feeStructure.id}>
                    <TableCell className="font-medium">
                      {feeStructure.name}
                    </TableCell>
                    <TableCell>{feeStructure.feeCategoryName}</TableCell>
                    <TableCell>{formatAmount(feeStructure.amount)}</TableCell>
                    <TableCell className="text-muted-foreground">
                      {scopeSummary(feeStructure)}
                    </TableCell>
                    <TableCell>
                      <Badge
                        variant={
                          feeStructure.status === "archived"
                            ? "muted"
                            : "default"
                        }
                      >
                        {FEE_STRUCTURE_STATUS_LABELS[feeStructure.status]}
                      </Badge>
                    </TableCell>
                    {canManage ? (
                      <TableCell>
                        <AdminRowActions
                          actions={[
                            {
                              label: "Edit",
                              available: feeStructure.status !== "archived",
                              element: (
                                <DropdownMenuItem
                                  onSelect={(event) => {
                                    event.preventDefault();
                                    setEditTarget(feeStructure);
                                  }}
                                >
                                  Edit
                                </DropdownMenuItem>
                              ),
                            },
                            {
                              label: "Archive",
                              available: feeStructure.status !== "archived",
                              element: (
                                <DropdownMenuItem
                                  onSelect={(event) => {
                                    event.preventDefault();
                                    setArchiveTarget(feeStructure);
                                  }}
                                >
                                  Archive
                                </DropdownMenuItem>
                              ),
                            },
                            {
                              label: "Delete",
                              element: (
                                <DropdownMenuItem
                                  onSelect={(event) => {
                                    event.preventDefault();
                                    setDeleteTarget(feeStructure);
                                  }}
                                  variant="destructive"
                                >
                                  Delete
                                </DropdownMenuItem>
                              ),
                            },
                          ]}
                          label={`${feeStructure.name} actions`}
                        />
                      </TableCell>
                    ) : null}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </div>

      <FeeStructureCreateDialog
        academicOptions={academicOptions}
        feeCategories={feeCategories}
        onMutated={refetchFeeStructures}
        onOpenChange={setCreateStructureOpen}
        open={createStructureOpen}
        tenantId={tenantId}
        tenantSlug={tenantSlug}
      />
      {editTarget ? (
        <FeeStructureEditDialog
          academicOptions={academicOptions}
          feeCategories={feeCategories}
          feeStructure={editTarget}
          onMutated={refetchFeeStructures}
          onOpenChange={(open) => {
            if (!open) setEditTarget(null);
          }}
          open={Boolean(editTarget)}
          tenantId={tenantId}
          tenantSlug={tenantSlug}
        />
      ) : null}
      {archiveTarget ? (
        <FeeStructureArchiveDialog
          feeStructure={archiveTarget}
          onMutated={refetchFeeStructures}
          onOpenChange={(open) => {
            if (!open) setArchiveTarget(null);
          }}
          open={Boolean(archiveTarget)}
          tenantId={tenantId}
          tenantSlug={tenantSlug}
        />
      ) : null}
      {deleteTarget ? (
        <FeeStructureDeleteDialog
          feeStructure={deleteTarget}
          onMutated={refetchFeeStructures}
          onOpenChange={(open) => {
            if (!open) setDeleteTarget(null);
          }}
          open={Boolean(deleteTarget)}
          tenantId={tenantId}
          tenantSlug={tenantSlug}
        />
      ) : null}
    </section>
  );
}
