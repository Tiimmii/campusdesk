-- Fixes a correlated-subquery column-shadowing bug in the examination-media
-- storage policies that has unconditionally denied every question/option
-- image upload since Story 7.1 (000059) first shipped - confirmed live:
-- zero rows have ever existed in storage.objects for this bucket.
--
-- The INSERT/UPDATE/DELETE policies' EXISTS subquery joins
-- public.question_banks qb and references a bare `name` column:
--   exists (
--     select 1 from public.question_banks qb
--     where qb.id = (storage.foldername(name))[5]::uuid ...
--   )
-- question_banks has its OWN `name` column (the bank's display name), so
-- Postgres resolves the unqualified `name` to the closest scope - qb.name -
-- instead of the intended storage.objects.name (the actual upload path).
-- Confirmed directly against the live deployed policies via pg_policies,
-- which show the compiled expression as storage.foldername(qb.name).
-- Since a bank's display name essentially never contains a '/',
-- storage.foldername(qb.name) returns an empty array, indexing into it
-- returns NULL, and `qb.id = NULL` is never true - the EXISTS subquery
-- always evaluated false, denying every write unconditionally.
--
-- Fixed by explicitly qualifying the reference as objects.name (the
-- policy's own table, storage.objects, is available under its bare
-- relation name inside the policy body). The SELECT policy's subquery
-- (joining memberships/user_profiles, neither of which has a `name`
-- column) was never ambiguous and needs no change.

alter policy examination_media_insert_permitted
on storage.objects
with check (
  bucket_id = 'examination-media'
  and public.has_tenant_permission(
    (storage.foldername(objects.name))[2]::uuid,
    'examinations.question_bank.manage'
  )
  and exists (
    select 1
    from public.question_banks qb
    where qb.id = (storage.foldername(objects.name))[5]::uuid
      and qb.tenant_id = (storage.foldername(objects.name))[2]::uuid
      and public.has_question_bank_scope(qb.tenant_id, qb.academic_level_id, qb.department_id)
  )
);

alter policy examination_media_update_permitted
on storage.objects
using (
  bucket_id = 'examination-media'
  and public.has_tenant_permission(
    (storage.foldername(objects.name))[2]::uuid,
    'examinations.question_bank.manage'
  )
  and exists (
    select 1
    from public.question_banks qb
    where qb.id = (storage.foldername(objects.name))[5]::uuid
      and qb.tenant_id = (storage.foldername(objects.name))[2]::uuid
      and public.has_question_bank_scope(qb.tenant_id, qb.academic_level_id, qb.department_id)
  )
)
with check (
  bucket_id = 'examination-media'
  and public.has_tenant_permission(
    (storage.foldername(objects.name))[2]::uuid,
    'examinations.question_bank.manage'
  )
  and exists (
    select 1
    from public.question_banks qb
    where qb.id = (storage.foldername(objects.name))[5]::uuid
      and qb.tenant_id = (storage.foldername(objects.name))[2]::uuid
      and public.has_question_bank_scope(qb.tenant_id, qb.academic_level_id, qb.department_id)
  )
);

alter policy examination_media_delete_permitted
on storage.objects
using (
  bucket_id = 'examination-media'
  and public.has_tenant_permission(
    (storage.foldername(objects.name))[2]::uuid,
    'examinations.question_bank.manage'
  )
  and exists (
    select 1
    from public.question_banks qb
    where qb.id = (storage.foldername(objects.name))[5]::uuid
      and qb.tenant_id = (storage.foldername(objects.name))[2]::uuid
      and public.has_question_bank_scope(qb.tenant_id, qb.academic_level_id, qb.department_id)
  )
);
