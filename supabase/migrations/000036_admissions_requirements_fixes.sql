-- S8-1 follow-up: fix three real bugs found by code review after 000035 had
-- already been applied to the linked remote project. Mirrors 000015/000016's
-- own precedent (fix a prior migration's gap with a new migration, never by
-- rewriting an already-applied one).
--
-- 1. uidx_admissions_requirements_tenant_field_key had no `status = 'active'`
--    filter, so archiving a field-kind requirement (e.g. "require email")
--    permanently blocked ever re-adding that same field - the archived row
--    kept occupying the unique slot forever, with no unarchive path.
-- 2. update_admissions_requirement_row had no already-archived guard, unlike
--    its sibling archive_admissions_requirement_row - an archived row could
--    be silently edited with a misleading `.updated` audit event.
-- 3. update_admissions_requirement_row's helper_text handling could not
--    distinguish "the payload didn't send helper_text" from "the payload
--    explicitly sent null to clear it" - coalesce() treated both the same,
--    so clearing helper text through the real Edit dialog silently no-opped
--    while the UI reported success.

-- ---------------------------------------------------------------------------
-- Fix 1: partial unique index must only cover active rows.
-- ---------------------------------------------------------------------------
drop index public.uidx_admissions_requirements_tenant_field_key;

create unique index uidx_admissions_requirements_tenant_field_key
  on public.admissions_requirements (tenant_id, field_key)
  where kind = 'field' and status = 'active';

-- ---------------------------------------------------------------------------
-- Fix 2 + 3: update_admissions_requirement_row.
-- ---------------------------------------------------------------------------
create or replace function public.update_admissions_requirement_row(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_id uuid,
  p_payload jsonb
)
returns table (id uuid)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_actor record;
  v_existing public.admissions_requirements%rowtype;
  v_label text;
  v_helper_text text;
  v_is_required boolean;
  v_changed boolean;
begin
  select * into v_actor
  from public.resolve_admissions_requirement_actor(p_tenant_id, p_tenant_slug);

  select * into v_existing
  from public.admissions_requirements
  where id = p_id and tenant_id = p_tenant_id
  for update;

  if v_existing.id is null then
    raise exception 'ADMISSIONS_REQUIREMENTS_NOT_FOUND';
  end if;

  -- Fix 2: mirror archive_admissions_requirement_row's own guard - an
  -- archived row is a closed record, not silently re-editable.
  if v_existing.status = 'archived' then
    raise exception 'ADMISSIONS_REQUIREMENTS_ALREADY_ARCHIVED';
  end if;

  begin
    v_is_required := coalesce((p_payload->>'is_required')::boolean, v_existing.is_required);
    if v_existing.kind = 'field' then
      v_label := v_existing.label;
      v_helper_text := v_existing.helper_text;
    else
      v_label := coalesce(nullif(trim(p_payload->>'label'), ''), v_existing.label);
      -- Fix 3: `p_payload ? 'helper_text'` (jsonb key-existence operator)
      -- distinguishes "key absent" (preserve) from "key present, value
      -- null/blank" (clear) - the original `coalesce(p_payload->>'helper_text',
      -- v_existing.helper_text)` could not tell those apart, since a JSON
      -- null and a missing key both produce SQL NULL from ->>.
      if p_payload ? 'helper_text' then
        v_helper_text := nullif(trim(coalesce(p_payload->>'helper_text', '')), '');
      else
        v_helper_text := v_existing.helper_text;
      end if;
    end if;
  exception
    when data_exception then
      raise exception 'ADMISSIONS_REQUIREMENTS_INVALID_PAYLOAD';
  end;

  v_changed :=
    v_label is distinct from v_existing.label
    or v_helper_text is distinct from v_existing.helper_text
    or v_is_required is distinct from v_existing.is_required;

  if not v_changed then
    return query select v_existing.id;
    return;
  end if;

  update public.admissions_requirements
  set label = v_label,
      helper_text = v_helper_text,
      is_required = v_is_required
  where id = p_id and tenant_id = p_tenant_id;

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, previous_values, new_values, data
  )
  values (
    p_tenant_id, v_actor.actor_profile_id, v_actor.actor_auth_user_id, v_actor.membership_id, v_actor.module_id,
    'admissions_requirements.updated', 'admissions_requirement', p_id, 'success', 'server_action',
    jsonb_build_object(
      'label', v_existing.label, 'helperText', v_existing.helper_text, 'isRequired', v_existing.is_required
    ),
    jsonb_build_object(
      'label', v_label, 'helperText', v_helper_text, 'isRequired', v_is_required
    ),
    jsonb_build_object(
      'description', 'Admissions application requirement was updated through the admissions-requirements RPC.',
      'auditContract', 'Row update and audit insert run inside one database function transaction.'
    )
  );

  return query select v_existing.id;
end;
$$;
