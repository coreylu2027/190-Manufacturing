begin;

-- Hash the exact snapshot returned to the application. Its ordered arrays include
-- shop quantities, claims, locations, QC outcomes and active corrections.
alter function public.manufacturing_engineering_sync_review_state(uuid) set schema manufacturing;
revoke all on function manufacturing.manufacturing_engineering_sync_review_state(uuid) from service_role;
create function public.manufacturing_engineering_sync_review_state(p_proposal_id uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select state || jsonb_build_object('stateToken', md5(state::text))
  from manufacturing.manufacturing_engineering_sync_review_state(p_proposal_id) state
$$;
revoke all on function public.manufacturing_engineering_sync_review_state(uuid) from public, anon, authenticated;
grant execute on function public.manufacturing_engineering_sync_review_state(uuid) to service_role;

do $migration$
declare
  definition text := pg_get_functiondef('public.manufacturing_decide_engineering_sync(uuid,uuid,text,jsonb,jsonb,jsonb,text)'::regprocedure);
  marker text := '  if p_decision = ''deny'' then';
begin
  if strpos(definition,marker) = 0 then raise exception 'Unexpected sync decision definition'; end if;
  execute replace(definition, marker, $guard$
  if p_decision = 'approve' then
    -- Exclude shop writes between the final comparison and the engineering commit.
    lock table manufacturing.requirements, manufacturing.operations, manufacturing.finishing,
      manufacturing.parts, manufacturing.assemblies, manufacturing.attachments,
      manufacturing.engineering_overrides in share row exclusive mode;
    if p_review->>'token' is distinct from
      md5(manufacturing.manufacturing_engineering_sync_review_state(p_proposal_id)::text) then
      raise sqlstate 'PT409' using message = 'Shop data changed. Review the current proposal before approving.';
    end if;
  end if;
$guard$ || marker);
end;
$migration$;

create function public.manufacturing_shop_name_owner(p_name text, p_except uuid)
returns uuid language sql stable security definer set search_path = '' as $$
  select id from public.profiles where id <> p_except
    and lower(btrim(display_name)) = lower(btrim(p_name)) limit 1
$$;

-- Serialize the availability check with profile creation, approvals and other renames.
create function manufacturing.change_shop_name(p_actor uuid, p_old text, p_new text, p_approved boolean)
returns void language plpgsql set search_path = '' as $$
declare profile public.profiles;
begin
  lock table public.profiles in share row exclusive mode;
  select * into profile from public.profiles where id = p_actor;
  if not found or profile.approved is distinct from p_approved or
    coalesce(nullif(btrim(profile.display_name),''),nullif(split_part(profile.email,'@',1),''),'Machinist') is distinct from p_old then
    raise sqlstate 'PT409' using message = 'Your account changed. Refresh and try again.';
  end if;
  if public.manufacturing_shop_name_owner(p_new,p_actor) is not null then
    raise sqlstate 'PT409' using message = format('Another account already uses the shop name "%s".',p_new);
  end if;
  if not p_approved and public.manufacturing_shop_name_owner(p_old,p_actor) is null then
    raise sqlstate 'PT409' using message = 'Account approval required';
  end if;
  update public.profiles set display_name = p_new, updated_at = clock_timestamp() where id = p_actor;
end;
$$;

create function public.manufacturing_rename_pending_account(p_actor uuid, p_old text, p_new text)
returns void language sql security definer set search_path = '' as $$
  select manufacturing.change_shop_name(p_actor,p_old,p_new,false)
$$;

create function public.manufacturing_rename_shop_account(p_request_id uuid, p_actor uuid, p_action text,
  p_expected text, p_changes jsonb, p_qc jsonb, p_result jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare replay boolean;
begin
  if p_action is distinct from 'rename' then raise exception 'Expected rename'; end if;
  lock table manufacturing.write_control in share row exclusive mode;
  select exists(select 1 from manufacturing.write_requests where request_id=p_request_id) into replay;
  if not replay then
    perform manufacturing.change_shop_name(p_actor,p_result->>'oldName',p_result->>'newName',true);
  end if;
  -- The commit verifies the snapshot (or the original request hash on replay).
  -- A rejected assignment change rolls the profile update back with it.
  return public.manufacturing_commit_with_qc_quantities(p_request_id,p_actor,p_action,p_expected,p_changes,p_qc,p_result);
end;
$$;

revoke all on function manufacturing.change_shop_name(uuid,text,text,boolean) from public, anon, authenticated, service_role;
revoke all on function public.manufacturing_shop_name_owner(text,uuid),
  public.manufacturing_rename_pending_account(uuid,text,text),
  public.manufacturing_rename_shop_account(uuid,uuid,text,text,jsonb,jsonb,jsonb) from public, anon, authenticated;
grant execute on function public.manufacturing_shop_name_owner(text,uuid),
  public.manufacturing_rename_pending_account(uuid,text,text),
  public.manufacturing_rename_shop_account(uuid,uuid,text,text,jsonb,jsonb,jsonb) to service_role;
commit;
