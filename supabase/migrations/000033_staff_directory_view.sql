-- S7-support: Staff list search/status/department filters were fixed in the
-- application layer (making user_profiles/staff embeds !inner - see the
-- s7 support doc, Theme 14) by working around a real PostgREST limitation:
-- filtering or ordering a top-level query by an EMBEDDED (joined) resource's
-- column only affects rows/ordering within that embed, never the parent
-- row set/order. That workaround fixed filtering, but there is no
-- equivalent workaround for ORDERING the parent query by an embedded
-- column at all - verified empirically against a live PostgREST instance
-- (order=user_profiles.order=display_name.asc silently has no effect on
-- the parent row order). Requested alphabetical sorting for the Staff
-- table therefore needs display_name/email to be a genuine top-level
-- column, not an embed - hence this view.
--
-- security_invoker = true (Postgres 15+) makes the view respect the
-- querying user's own RLS policies on the underlying memberships/
-- user_profiles tables exactly as if they were queried directly - this is
-- a read convenience/flattening view, not a new authorization boundary.
create view public.staff_directory
with (security_invoker = true) as
select
  m.id,
  m.tenant_id,
  m.role_template_id,
  m.scope,
  m.deleted_at,
  m.created_at,
  up.display_name,
  up.email
from public.memberships m
join public.user_profiles up on up.id = m.user_profile_id;

comment on view public.staff_directory
is 'Read-only flattening of memberships + user_profiles for the Staff table - exists so display_name/email can be searched, filtered, and ordered as genuine top-level columns instead of a PostgREST embed (embeds cannot correctly filter/order the parent row set - see the migration header comment). Not used for writes; all staff/membership mutations still go through the existing security-definer RPCs against the base tables.';

-- 000012's `alter default privileges ... grant select on tables to
-- authenticated` already covers new views, but this stays explicit for
-- the same reason every other grant in this codebase is explicit: it is
-- the actual authorized read surface, not an accident of a blanket rule.
grant select on public.staff_directory to authenticated;
