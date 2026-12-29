-- Lets an approved administrator hide a whole robot from the app. A robot is
-- identified by the code in its document or part numbers (lib/manufacturing/robots.ts
-- works it out), and is shown until a row here says otherwise. Hiding changes no
-- requirement, operation, finishing, or QC row, so showing it again restores
-- everything exactly as it was.
begin;

create table manufacturing.robots (
  code text primary key check (code ~ '^[A-Za-z0-9-]{1,20}$'),
  -- Null uses the name derived from the code.
  name text check (name = btrim(name) and length(name) between 1 and 60),
  hidden boolean not null default false,
  changed_by text not null,
  changed_at timestamptz not null default clock_timestamp()
);
alter table manufacturing.robots enable row level security;
revoke all on manufacturing.robots from public, anon, authenticated, service_role;

-- A change invalidates the cached snapshot and refreshes every open page.
create trigger broadcast_robot_changes after insert or update or delete on manufacturing.robots
  for each statement execute function manufacturing.broadcast_change();

create function public.manufacturing_robot_settings()
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(to_jsonb(r) order by r.code), '[]'::jsonb) from manufacturing.robots r;
$$;

-- A null name or hidden leaves that setting alone. Repeating a call is harmless.
create function public.manufacturing_set_robot(p_actor uuid, p_code text, p_name text, p_hidden boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare actor_name text; saved manufacturing.robots;
begin
  if not exists(select 1 from manufacturing.write_control where enabled) then
    raise exception 'Supabase manufacturing writes are disabled' using errcode = '42501';
  end if;
  select display_name into actor_name from public.profiles where id = p_actor and approved and role = 'admin';
  if not found then raise exception 'Approved administrator required' using errcode = '42501'; end if;
  if p_name is null and p_hidden is null then raise exception 'Nothing to change'; end if;
  insert into manufacturing.robots as r (code, name, hidden, changed_by)
  values (p_code, p_name, coalesce(p_hidden, false), coalesce(actor_name, p_actor::text))
  on conflict (code) do update set name = coalesce(p_name, r.name), hidden = coalesce(p_hidden, r.hidden),
    changed_by = excluded.changed_by, changed_at = clock_timestamp()
  returning * into saved;
  return to_jsonb(saved);
end;
$$;

revoke all on function public.manufacturing_robot_settings() from public, anon, authenticated;
grant execute on function public.manufacturing_robot_settings() to service_role;
revoke all on function public.manufacturing_set_robot(uuid,text,text,boolean) from public, anon, authenticated;
grant execute on function public.manufacturing_set_robot(uuid,text,text,boolean) to service_role;

commit;
