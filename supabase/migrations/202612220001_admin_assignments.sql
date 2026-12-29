-- Administrators can claim work for someone else. The write is recorded as its
-- own action, so the audit trail names the administrator as the actor while the
-- quantity ledger (or finishing machinist) names the person who was assigned.
-- Patch the deployed function without changing its owner, grants or other behavior.
begin;

do $migration$
declare
  definition text := pg_get_functiondef('public.manufacturing_commit(uuid,uuid,text,text,jsonb,jsonb,jsonb)'::regprocedure);
  actions text := $m$'finishing_claim','finishing_release',$m$;
  admin_actions text := $m$p_action in ('patch_operation','cam_handoff',$m$;
begin
  if position('finishing_assign' in definition) > 0 then return; end if;
  if (length(definition)-length(replace(definition,actions,'')))/length(actions) <> 1
    or (length(definition)-length(replace(definition,admin_actions,'')))/length(admin_actions) <> 1 then
    raise exception 'Unexpected manufacturing commit function; refusing to patch';
  end if;
  definition := replace(definition, actions, $m$'assign','finishing_assign',$m$ || actions);
  execute replace(definition, admin_actions, admin_actions || $m$'assign','finishing_assign',$m$);
end;
$migration$;
commit;
