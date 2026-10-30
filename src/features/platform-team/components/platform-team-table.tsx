"use client";

import { useState } from "react";

import { AdminRowActions } from "@/components/admin/admin-row-actions";
import { AdminTableEmptyState } from "@/components/admin/admin-table-empty-state";
import {
  AdminTableScrollArea,
  AdminTableShell,
} from "@/components/admin/admin-table";
import { Badge } from "@/components/ui/badge";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type { PlatformTeamMemberRow } from "@/features/platform-team/platform-team-queries";
import { RemovePlatformMembershipButton } from "@/features/platform-team/components/remove-platform-membership-button";
import { ResendPlatformInvitationButton } from "@/features/platform-team/components/resend-platform-invitation-button";
import { RestorePlatformMembershipAccessButton } from "@/features/platform-team/components/restore-platform-membership-access-button";
import { RevokePlatformMembershipAccessButton } from "@/features/platform-team/components/revoke-platform-membership-access-button";

function formatDate(value: string | null) {
  if (!value) return "Not yet";
  return new Intl.DateTimeFormat("en", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(value));
}

function MembershipStatusBadge({ row }: { row: PlatformTeamMemberRow }) {
  if (row.membershipStatus === "revoked") {
    return <Badge variant="destructive">Access revoked</Badge>;
  }

  if (row.membershipStatus === "invited") {
    const invitationTone =
      row.invitationStatus === "failed" ? "destructive" : "secondary";
    const invitationLabel =
      row.invitationStatus === "failed"
        ? "Invitation failed"
        : row.invitationStatus === "pending"
          ? "Invitation pending"
          : "Not yet invited";
    return <Badge variant={invitationTone}>{invitationLabel}</Badge>;
  }

  return <Badge variant="success">Active</Badge>;
}

function memberDisplayName(row: PlatformTeamMemberRow) {
  return row.displayName ?? row.email ?? "Unnamed";
}

export function PlatformTeamTable({ rows }: { rows: PlatformTeamMemberRow[] }) {
  const [revokeTarget, setRevokeTarget] = useState<PlatformTeamMemberRow | null>(
    null,
  );
  const [restoreTarget, setRestoreTarget] = useState<PlatformTeamMemberRow | null>(
    null,
  );
  const [removeTarget, setRemoveTarget] = useState<PlatformTeamMemberRow | null>(
    null,
  );
  const [resendTarget, setResendTarget] = useState<PlatformTeamMemberRow | null>(
    null,
  );

  return (
    <section className="space-y-4" aria-labelledby="platform-team-heading">
      <AdminTableShell>
        <AdminTableScrollArea>
          <Table aria-label="Platform team members" className="border-collapse">
            <TableHeader>
              <TableRow className="border-t-0">
                <TableHead>Name</TableHead>
                <TableHead>Email</TableHead>
                <TableHead>Role</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Invited</TableHead>
                <TableHead>Action</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.length === 0 ? (
                <AdminTableEmptyState
                  colSpan={6}
                  description="Invite the first Platform team member using the form below."
                  title="No Platform team members yet"
                />
              ) : (
                rows.map((row) => {
                  const name = memberDisplayName(row);
                  // revoke_platform_membership_access (000128) only ever flips
                  // memberships.status, never the shared user_profiles.status
                  // - the same login could be active at a school tenant too.
                  const revoked = row.membershipStatus === "revoked";
                  const canResend =
                    row.membershipStatus === "invited" &&
                    row.invitationStatus !== "accepted";

                  return (
                    <TableRow key={row.membershipId}>
                      <TableCell className="font-medium">{name}</TableCell>
                      <TableCell className="text-muted-foreground">
                        {row.email ?? "Not provided"}
                      </TableCell>
                      <TableCell className="text-muted-foreground">
                        {row.roleDisplayName ?? "Platform Super Admin"}
                      </TableCell>
                      <TableCell>
                        <MembershipStatusBadge row={row} />
                      </TableCell>
                      <TableCell className="text-muted-foreground">
                        {formatDate(row.invitedAt)}
                      </TableCell>
                      <TableCell>
                        <AdminRowActions
                          actions={[
                            {
                              label: "Resend invitation",
                              available: canResend,
                              element: (
                                <DropdownMenuItem
                                  onSelect={(event) => {
                                    event.preventDefault();
                                    setResendTarget(row);
                                  }}
                                >
                                  Resend invitation
                                </DropdownMenuItem>
                              ),
                            },
                            {
                              label: "Revoke access",
                              available:
                                !revoked && row.membershipStatus === "active",
                              element: (
                                <DropdownMenuItem
                                  onSelect={(event) => {
                                    event.preventDefault();
                                    setRevokeTarget(row);
                                  }}
                                  variant="destructive"
                                >
                                  Revoke access
                                </DropdownMenuItem>
                              ),
                            },
                            {
                              label: "Restore access",
                              available: revoked,
                              element: (
                                <DropdownMenuItem
                                  onSelect={(event) => {
                                    event.preventDefault();
                                    setRestoreTarget(row);
                                  }}
                                >
                                  Restore access
                                </DropdownMenuItem>
                              ),
                            },
                            {
                              label: "Remove",
                              element: (
                                <DropdownMenuItem
                                  onSelect={(event) => {
                                    event.preventDefault();
                                    setRemoveTarget(row);
                                  }}
                                  variant="destructive"
                                >
                                  Remove team member
                                </DropdownMenuItem>
                              ),
                            },
                          ]}
                          label={`${name} actions`}
                        />
                      </TableCell>
                    </TableRow>
                  );
                })
              )}
            </TableBody>
          </Table>
        </AdminTableScrollArea>
      </AdminTableShell>

      {revokeTarget ? (
        <RevokePlatformMembershipAccessButton
          hideTrigger
          membershipId={revokeTarget.membershipId}
          memberName={memberDisplayName(revokeTarget)}
          onOpenChange={(open) => {
            if (!open) setRevokeTarget(null);
          }}
          open
        />
      ) : null}

      {restoreTarget ? (
        <RestorePlatformMembershipAccessButton
          hideTrigger
          membershipId={restoreTarget.membershipId}
          memberName={memberDisplayName(restoreTarget)}
          onOpenChange={(open) => {
            if (!open) setRestoreTarget(null);
          }}
          open
        />
      ) : null}

      {removeTarget ? (
        <RemovePlatformMembershipButton
          hideTrigger
          membershipId={removeTarget.membershipId}
          memberName={memberDisplayName(removeTarget)}
          onOpenChange={(open) => {
            if (!open) setRemoveTarget(null);
          }}
          open
        />
      ) : null}

      {resendTarget ? (
        <ResendPlatformInvitationButton
          displayName={memberDisplayName(resendTarget)}
          email={resendTarget.email ?? ""}
          hideTrigger
          membershipId={resendTarget.membershipId}
          onOpenChange={(open) => {
            if (!open) setResendTarget(null);
          }}
          open
        />
      ) : null}
    </section>
  );
}
