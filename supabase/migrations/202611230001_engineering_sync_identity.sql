-- Apply to the installed engineering RPC, preserving its CAM and COTS patches.
begin;

alter table manufacturing.attachments drop constraint attachments_source_url_key,
  add constraint attachments_source_url_key unique (source_url) deferrable initially immediate;

do $migration$
declare
  definition text := pg_get_functiondef('public.manufacturing_apply_engineering_sync(uuid,jsonb)'::regprocedure);
  declaration text := '  position_value integer;';
  legacy_revision text := $expr$coalesce(nullif(r.required_part_revision,''),p.revision,'')$expr$;
  parts_start text := '    for v in select value from jsonb_array_elements(p_payload->''parts'') loop';
  group_start text := '      position_value:=0;';
  group_end text := '      if g->>''kind''=''drawing-pdf'' then';
begin
  if strpos(definition,declaration) = 0 or strpos(definition,legacy_revision) = 0
    or strpos(definition,parts_start) = 0 or strpos(definition,group_start) = 0 or strpos(definition,group_end) = 0 then
    raise exception 'Unexpected engineering sync definition';
  end if;
  definition := replace(definition,declaration,'  prior_part_revisions jsonb;' || chr(10) || declaration);
  definition := replace(definition,parts_start,$snapshot$
    select jsonb_object_agg(p.part_number,p.revision) into prior_part_revisions
    from manufacturing.parts p join jsonb_array_elements(p_payload->'parts') incoming
      on p.part_number=incoming->>'part_number';
$snapshot$ || parts_start);
  definition := replace(definition,legacy_revision,
    $expr$coalesce(nullif(r.required_part_revision,''),prior_part_revisions->>p.part_number,'')$expr$);
  -- A surviving URL may move to a position still occupied by its previous sibling.
  -- Check uniqueness after truncating the old group, inside the rollback handler.
  definition := replace(definition,group_start,
    E'      set constraints manufacturing.attachments_source_url_key deferred;\n' || group_start);
  definition := replace(definition,group_end,
    E'      set constraints manufacturing.attachments_source_url_key immediate;\n' || group_end);
  execute definition;
end;
$migration$;
commit;
