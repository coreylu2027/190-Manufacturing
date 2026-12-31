-- Lets a write read and verify only the requirements it changes. The original
-- token hashes the whole shop, so simultaneous writes to unrelated parts refuse
-- each other and every retry reads and hashes everything again.
--
-- A scoped token is "r<requirement ids>:<md5>". Whole-shop tokens keep working, so
-- this can be applied before or after the app that uses it, and changes no rows.
begin;

-- Everything a plan for these requirements depends on. Duplicate operation rows are
-- resolved by operation key, so rows sharing a key are included wherever they are.
create function manufacturing.write_snapshot_for(p_requirement_ids bigint[]) returns jsonb
language sql stable set search_path = '' as $$
  with scoped_operations as (
    select o.* from manufacturing.operations o
    where o.requirement_id = any(p_requirement_ids)
      or (o.operation_key <> '' and o.operation_key in (
        select own.operation_key from manufacturing.operations own where own.requirement_id = any(p_requirement_ids)))
  ), scoped_reviews as (
    select q.* from public.quality_control q
    where q.production_requirement_id = any(p_requirement_ids)
      or q.operation_id in (select o.id from scoped_operations o)
  )
  select jsonb_build_object('rows', jsonb_build_object(
    'operations', coalesce((select jsonb_agg(to_jsonb(o) order by o.id) from scoped_operations o), '[]'),
    'requirements', coalesce((select jsonb_agg(to_jsonb(r) order by r.id) from manufacturing.requirements r
      where r.id = any(p_requirement_ids)), '[]'),
    'finishing', coalesce((select jsonb_agg(to_jsonb(f) order by f.id) from manufacturing.finishing f
      where f.requirement_id = any(p_requirement_ids)), '[]')),
    'reviews', coalesce((select jsonb_agg(to_jsonb(q) order by q.id) from scoped_reviews q), '[]'),
    'retractions', coalesce((select jsonb_agg(to_jsonb(v) order by v.review_id)
      from manufacturing.quality_review_retractions v where v.review_id in (select q.id from scoped_reviews q)), '[]'));
$$;

-- The write state for the requirements behind these rows. Part and assembly rows only
-- label notifications, so as in the whole-shop state they are not part of the token.
create function public.manufacturing_write_state_for(p_entity text, p_ids bigint[]) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  requirement_ids bigint[];
  state jsonb;
begin
  if p_entity is null or p_entity not in ('requirements', 'operations', 'finishing') or p_ids is null then
    raise exception 'Invalid write scope';
  end if;
  select coalesce(array_agg(distinct found.id order by found.id), '{}') into requirement_ids from (
    select r.id from manufacturing.requirements r where p_entity = 'requirements' and r.id = any(p_ids)
    union all select o.requirement_id from manufacturing.operations o where p_entity = 'operations' and o.id = any(p_ids)
    union all select f.requirement_id from manufacturing.finishing f where p_entity = 'finishing' and f.id = any(p_ids)
  ) found where found.id is not null;
  state := manufacturing.write_snapshot_for(requirement_ids);
  return jsonb_set(state, '{rows}', (state->'rows') || jsonb_build_object(
      'parts', coalesce((select jsonb_agg(to_jsonb(p) order by p.id) from manufacturing.parts p
        where p.id in (select r.part_id from manufacturing.requirements r where r.id = any(requirement_ids))), '[]'),
      'assemblies', coalesce((select jsonb_agg(to_jsonb(a) order by a.id) from manufacturing.assemblies a
        where a.id in (select r.assembly_id from manufacturing.requirements r where r.id = any(requirement_ids))), '[]')))
    || jsonb_build_object('token', 'r' || array_to_string(requirement_ids, ',') || ':' || md5(state::text));
end;
$$;

-- Whether nothing the plan read has changed. Callers hold the write locks. A scoped
-- token vouches only for its own requirements, so a write to any other is refused.
create function manufacturing.write_token_is_current(p_token text, p_changes jsonb, p_qc jsonb) returns boolean
language plpgsql stable set search_path = '' as $$
declare
  scope text := substring(p_token from '^r(-?[0-9]+(?:,-?[0-9]+)*):[0-9a-f]{32}$');
  requirement_ids bigint[];
begin
  if scope is null then
    return p_token is not distinct from md5(manufacturing.write_snapshot()::text);
  end if;
  requirement_ids := string_to_array(scope, ',')::bigint[];
  if (p_qc is not null and ((p_qc->>'requirement_id')::bigint = any(requirement_ids)) is not true)
    or exists (
      select 1 from jsonb_array_elements(p_changes) change
      where (case change->>'entity'
        when 'requirements' then (change->>'id')::bigint
        when 'operations' then (select o.requirement_id from manufacturing.operations o where o.id = (change->>'id')::bigint)
        when 'finishing' then (select f.requirement_id from manufacturing.finishing f where f.id = (change->>'id')::bigint)
      end = any(requirement_ids)) is not true
    ) then
    raise exception 'Write reaches outside its snapshot';
  end if;
  return p_token = 'r' || scope || ':' || md5(manufacturing.write_snapshot_for(requirement_ids)::text);
end;
$$;

revoke all on function manufacturing.write_snapshot_for(bigint[]), manufacturing.write_token_is_current(text,jsonb,jsonb)
  from public, anon, authenticated, service_role;
revoke all on function public.manufacturing_write_state_for(text,bigint[]) from public, anon, authenticated;
grant execute on function public.manufacturing_write_state_for(text,bigint[]) to service_role;

-- Swap the token check in the deployed functions without changing their owners, grants
-- or other behavior. Renames, obsoletion, visibility and engineering corrections keep
-- whole-shop tokens: they are rare, and some of them reach many requirements.
do $migration$
declare
  target record;
  definition text;
  marker text := 'p_expected is distinct from md5(manufacturing.write_snapshot()::text)';
begin
  for target in select * from (values
    ('public.manufacturing_commit(uuid,uuid,text,text,jsonb,jsonb,jsonb)', 'p_changes, p_qc'),
    ('public.manufacturing_commit_with_locations(uuid,uuid,text,text,jsonb,jsonb,jsonb)', 'p_changes, p_qc'),
    ('public.manufacturing_update_requirement_notes(uuid,uuid,text,bigint,text,jsonb)',
      $m$'[]'::jsonb, jsonb_build_object('requirement_id', p_requirement_id)$m$)
  ) as functions(signature, touched) loop
    definition := pg_get_functiondef(target.signature::regprocedure);
    if (length(definition) - length(replace(definition, marker, ''))) / length(marker) <> 1 then
      raise exception 'Unexpected definition of %; refusing to patch', target.signature;
    end if;
    execute replace(definition, marker, format('not manufacturing.write_token_is_current(p_expected, %s)', target.touched));
  end loop;
end;
$migration$;

commit;
