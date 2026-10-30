-- S5-Support: authenticated role base grants for RLS verification and safe client reads.
-- PostgreSQL checks table privileges before RLS policies. Earlier migrations
-- created RLS policies for authenticated actors but omitted the matching base
-- table privileges, causing pgTAP tests that use `set local role authenticated`
-- to fail with permission denied before RLS could be evaluated.

grant usage on schema public to authenticated;

grant select, insert, update, delete
on all tables in schema public
to authenticated;

-- S5 only needs broad direct reads. Write-audited academic structure mutations
-- must keep flowing through Server Actions so audit behavior cannot be bypassed
-- by a direct Supabase table write.
revoke insert, update, delete on
  public.academic_sessions,
  public.academic_terms,
  public.academic_levels,
  public.departments,
  public.subjects
from authenticated;

-- Self-profile updates exist, but direct table writes must not let actors change
-- sensitive identity/state fields such as email, status, metadata, or deletion.
revoke update on table public.user_profiles from authenticated;

grant update (
  display_name,
  avatar_url,
  updated_at
) on table public.user_profiles to authenticated;

-- Keep S2.2's intentionally narrow direct-update surface for access requests:
-- platform actors may update decision fields, but intake/provisioning fields
-- remain protected from direct table updates.
revoke update on table public.access_requests from authenticated;

grant update (
  status,
  notes,
  reviewed_by_profile_id,
  reviewed_at,
  updated_at
) on table public.access_requests to authenticated;

alter default privileges in schema public
revoke insert, update, delete on tables from authenticated;

alter default privileges in schema public
grant select on tables to authenticated;
