-- Lets administrators choose in the app which robots the Onshape sync covers:
-- each has a name, its part-number prefixes, and links to its manufacturing-root
-- assemblies. The sync reads these at the start of a run and uses the GitHub
-- variables only while none are saved. Saving changes no manufacturing record.
begin;

create table manufacturing.sync_robots (
  id uuid primary key default gen_random_uuid(),
  name text not null check (name = btrim(name) and length(name) between 1 and 60 and position(',' in name) = 0),
  prefixes text[] not null check (cardinality(prefixes) between 1 and 20),
  links text[] not null check (cardinality(links) between 1 and 50),
  enabled boolean not null default true,
  -- Assemblies last synced before this are read again even at an unchanged
  -- revision, because the prefixes that select their parts may have changed.
  recheck_after timestamptz not null default clock_timestamp(),
  changed_by text not null,
  changed_at timestamptz not null default clock_timestamp()
);
create unique index sync_robots_name on manufacturing.sync_robots (lower(name));
alter table manufacturing.sync_robots enable row level security;
revoke all on manufacturing.sync_robots from public, anon, authenticated, service_role;

create function public.manufacturing_sync_robots()
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name, 'prefixes', prefixes, 'links', links,
    'enabled', enabled, 'recheckAfter', recheck_after, 'changedBy', changed_by, 'changedAt', changed_at) order by lower(name)), '[]'::jsonb)
  from manufacturing.sync_robots;
$$;

-- A null id adds a robot; otherwise every setting of that robot is replaced.
create function public.manufacturing_save_sync_robot(p_actor uuid, p_id uuid, p_name text, p_prefixes text[], p_links text[], p_enabled boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare actor_name text; saved manufacturing.sync_robots; other text;
begin
  if not exists(select 1 from manufacturing.write_control where enabled) then
    raise exception 'Supabase manufacturing writes are disabled' using errcode = '42501';
  end if;
  select display_name into actor_name from public.profiles where id = p_actor and approved and role = 'admin';
  if not found then raise exception 'Approved administrator required' using errcode = '42501'; end if;
  if exists(select 1 from unnest(p_prefixes) p where p is null or p !~ '^[A-Za-z0-9][A-Za-z0-9-]{1,39}$') then
    raise exception 'Invalid part-number prefix';
  end if;
  -- The sync signs its requests with the Onshape key, so it may only ever be sent to Onshape.
  if exists(select 1 from unnest(p_links) l where l is null
    or l !~ '^https://([a-z0-9-]+\.)*onshape\.com/documents/[0-9a-f]+/w/[0-9a-f]+/e/[0-9a-f]+(\?configuration=[^[:space:],]+)?$') then
    raise exception 'Invalid Onshape assembly link';
  end if;

  -- Two administrators saving at once must not both claim one name or assembly.
  perform pg_catalog.pg_advisory_xact_lock(190, 20261222);
  select r.name into other from manufacturing.sync_robots r where lower(r.name) = lower(p_name) and r.id is distinct from p_id;
  if found then raise exception 'Another robot is already named %', other using errcode = 'PT409'; end if;
  -- The sync refuses an assembly listed twice, whichever robots list it.
  if (select count(*) <> count(distinct regexp_replace(l, '^.*/documents/([0-9a-f]+)/w/[0-9a-f]+/e/([0-9a-f]+).*$', '\1/\2')) from unnest(p_links) l) then
    raise exception 'The same assembly is listed twice' using errcode = 'PT409';
  end if;
  select r.name into other from manufacturing.sync_robots r, unnest(r.links) theirs, unnest(p_links) ours
  where r.id is distinct from p_id
    and regexp_replace(theirs, '^.*/documents/([0-9a-f]+)/w/[0-9a-f]+/e/([0-9a-f]+).*$', '\1/\2')
      = regexp_replace(ours, '^.*/documents/([0-9a-f]+)/w/[0-9a-f]+/e/([0-9a-f]+).*$', '\1/\2') limit 1;
  if found then raise exception 'One of these assemblies already belongs to %', other using errcode = 'PT409'; end if;

  if p_id is null then
    insert into manufacturing.sync_robots(name, prefixes, links, enabled, changed_by)
    values (p_name, p_prefixes, p_links, p_enabled, coalesce(actor_name, p_actor::text)) returning * into saved;
  else
    update manufacturing.sync_robots r set name = p_name, prefixes = p_prefixes, links = p_links, enabled = p_enabled,
      -- A new link may be an assembly that was synced with another robot's prefixes.
      recheck_after = case when r.prefixes @> p_prefixes and p_prefixes @> r.prefixes and r.links @> p_links
        then r.recheck_after else clock_timestamp() end,
      changed_by = coalesce(actor_name, p_actor::text), changed_at = clock_timestamp()
    where r.id = p_id returning * into saved;
    if not found then raise exception 'Another administrator removed this robot. Refresh and try again.' using errcode = 'PT409'; end if;
  end if;
  return jsonb_build_object('id', saved.id);
end;
$$;

-- Stops syncing a robot. Everything already synced stays in the shop. Repeating a call is harmless.
create function public.manufacturing_delete_sync_robot(p_actor uuid, p_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if not exists(select 1 from manufacturing.write_control where enabled) then
    raise exception 'Supabase manufacturing writes are disabled' using errcode = '42501';
  end if;
  if not exists(select 1 from public.profiles where id = p_actor and approved and role = 'admin') then
    raise exception 'Approved administrator required' using errcode = '42501';
  end if;
  delete from manufacturing.sync_robots where id = p_id;
  return jsonb_build_object('id', p_id);
end;
$$;

-- Adds when each root was last synced, to compare with recheck_after. Grants are unchanged.
create or replace function public.manufacturing_engineering_sync_state()
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'Assembly Number', assembly_number, 'Latest Released Revision', latest_released_revision,
    'Sync Schema Version', sync_schema_version, 'Discovery Master', discovery_master,
    'Integration Status', integration_status, 'CAD Synced', cad_synced, 'Last Synced At', last_synced_at
  )), '[]'::jsonb) from manufacturing.assemblies;
$$;

revoke all on function public.manufacturing_sync_robots() from public, anon, authenticated;
grant execute on function public.manufacturing_sync_robots() to service_role;
revoke all on function public.manufacturing_save_sync_robot(uuid,uuid,text,text[],text[],boolean) from public, anon, authenticated;
grant execute on function public.manufacturing_save_sync_robot(uuid,uuid,text,text[],text[],boolean) to service_role;
revoke all on function public.manufacturing_delete_sync_robot(uuid,uuid) from public, anon, authenticated;
grant execute on function public.manufacturing_delete_sync_robot(uuid,uuid) to service_role;

commit;
