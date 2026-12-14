-- manifest: sfy 5022: origem manual nunca vazia (repete a automática) e origens filtráveis no funil (pedidos da Mariana de 11/12/2026)
--
-- Regra da cliente (11/12/2026): "Origem manual" é obrigatória; quando o lead é gerado
-- automaticamente, ela repete a origem automática; e as duas são filtros dos funis.
--   1. `fn_sfy_origem_legivel`: WhatsApp e cadastro manual também em palavras (espelho de
--      lib/sfy/origem-legivel.ts);
--   2. `origem_automatica(crm_leads)`: coluna calculada do PostgREST, para filtrar pela consulta;
--   3. gatilho: nos funis com o campo `fonte_manual`, o valor vazio vira a origem automática
--      (cadastro manual: "Inserção manual"), e apagar um valor existente o mantém;
--   4. `fn_sfy_origens_do_funil`: as opções dos filtros (só service_role).

create or replace function public.fn_sfy_origem_legivel(p_source text, p_meta jsonb)
returns text
language sql
immutable
set search_path = public, pg_temp
as $$
  select case
    when coalesce(p_source, '') = 'importado' then
      case
        when coalesce(nullif(btrim(p_meta->>'fonte_rd'), ''), 'Desconhecido') <> 'Desconhecido'
          then 'RD Station: ' || btrim(p_meta->>'fonte_rd')
        when p_meta->>'origem_base' ilike 'RD%' then 'RD Station'
        when p_meta->>'origem_base' ilike '%venda direta%' then 'Salesforce (venda direta)'
        when p_meta->>'origem_base' ilike 'SF%' then 'Salesforce (parceiros)'
        else 'Importado'
      end
    when coalesce(p_source, '') = 'webhook'
         and (p_meta ? 'ad_id' or p_meta ? 'campaign_id' or p_meta->>'utm_source' ilike any (array['%facebook%', '%meta%', '%instagram%', 'fb', 'ig']))
      then 'Meta Ads (formulário)'
    when btrim(coalesce(p_source, '')) in ('manual', 'sem_identificacao') then 'Cadastro manual'
    when btrim(coalesce(p_source, '')) in ('whatsapp', 'whatsapp_operador') then 'WhatsApp'
    else coalesce(nullif(btrim(p_source), ''), '')
  end
$$;

create or replace function public.origem_automatica(p_lead public.crm_leads)
returns text
language sql
stable
set search_path = public, pg_temp
as $$
  select public.fn_sfy_origem_legivel(p_lead.source, p_lead.source_metadata)
$$;
revoke all on function public.origem_automatica(public.crm_leads) from public, anon;
grant execute on function public.origem_automatica(public.crm_leads) to authenticated, service_role;

create or replace function public.fn_sfy_origem_manual_repete()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_auto text;
begin
  if coalesce(btrim(new.custom_fields->>'fonte_manual'), '') <> '' then
    return new;
  end if;
  if not exists (
    select 1 from public.crm_pipelines p
     where p.id = new.pipeline_id
       and p.settings @> '{"fields": [{"key": "fonte_manual"}]}'::jsonb
  ) then
    return new;
  end if;
  if tg_op = 'UPDATE' then
    v_auto := nullif(btrim(old.custom_fields->>'fonte_manual'), '');
  end if;
  if v_auto is null then
    v_auto := public.fn_sfy_origem_legivel(new.source, new.source_metadata);
    if v_auto in ('', 'Cadastro manual') then
      v_auto := 'Inserção manual';
    end if;
  end if;
  new.custom_fields := coalesce(new.custom_fields, '{}'::jsonb) || jsonb_build_object('fonte_manual', v_auto);
  return new;
end;
$$;
revoke all on function public.fn_sfy_origem_manual_repete() from public, anon, authenticated;

-- Roda depois de `trg_sfy_origem_manual` (ordem alfabética), que define o `source` do cadastro manual.
drop trigger if exists trg_sfy_origem_manual_repete on public.crm_leads;
create trigger trg_sfy_origem_manual_repete
  before insert or update of custom_fields, pipeline_id on public.crm_leads
  for each row execute function public.fn_sfy_origem_manual_repete();

create or replace function public.fn_sfy_origens_do_funil(p_org uuid, p_funil uuid)
returns table (tipo text, valor text, total bigint)
language sql
stable
set search_path = public, pg_temp
as $$
  select 'automatica', public.fn_sfy_origem_legivel(l.source, l.source_metadata), count(*)
    from public.crm_leads l
   where l.organization_id = p_org and l.pipeline_id = p_funil and l.status <> 'archived'
   group by 2
  union all
  select 'manual', btrim(l.custom_fields->>'fonte_manual'), count(*)
    from public.crm_leads l
   where l.organization_id = p_org and l.pipeline_id = p_funil and l.status <> 'archived'
     and coalesce(btrim(l.custom_fields->>'fonte_manual'), '') <> ''
   group by 2
$$;
revoke all on function public.fn_sfy_origens_do_funil(uuid, uuid) from public, anon, authenticated;
grant execute on function public.fn_sfy_origens_do_funil(uuid, uuid) to service_role;

notify pgrst, 'reload schema';
