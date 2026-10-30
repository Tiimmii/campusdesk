-- Live feedback: re-inviting user@example.test to Platform (after an
-- earlier invite for that same email/role was removed) failed with a
-- generic "The Platform team invitation could not be sent" - no useful detail
-- anywhere, not even in the server log, because the raw error thrown away
-- by mapClaimError's fallback branch was a genuine Postgres 23505:
--
--   duplicate key value violates unique constraint
--   "uidx_memberships_tenant_user_role"
--   DETAIL: Key (tenant_id, user_profile_id, role_template_id)=(...)
--   already exists.
--
-- Root cause: uidx_memberships_tenant_user_role is a PLAIN unique index on
-- (tenant_id, user_profile_id, role_template_id) with no
-- "where deleted_at is null" clause. Every claim_*_invitation_attempt RPC's
-- "find an existing membership, else insert" logic already correctly
-- scopes its own SELECT to deleted_at is null - but the INSERT it falls
-- back to has no such exemption at the index level, so once a membership
-- for a given (tenant, profile, role) combination is ever soft-deleted
-- (e.g. via the Platform team "Remove" action, or the equivalent for staff/
-- student/guardian), that exact combination can never be re-created again,
-- for any invitation type - this table is shared by all five invitation
-- flows (staff, student, guardian, platform, initial-admin), not just Platform's.
--
-- Fix: make the index partial, scoped to live rows only, matching the
-- soft-delete convention used everywhere else in this schema. A
-- soft-deleted row no longer participates in the uniqueness check at all,
-- so removing and re-inviting the same person to the same role now works
-- exactly as the RPC logic already assumed it would.
drop index if exists public.uidx_memberships_tenant_user_role;

create unique index uidx_memberships_tenant_user_role
  on public.memberships (tenant_id, user_profile_id, role_template_id)
  where deleted_at is null;

comment on index public.uidx_memberships_tenant_user_role is
'Partial unique index (deleted_at is null only) - a soft-deleted membership must not permanently block re-creating the same (tenant, profile, role) combination later. Was previously a plain (non-partial) unique index; fixed after a live re-invite failure (user@example.test) surfaced this for Platform, but the bug applied to every invitation type sharing this table.';
