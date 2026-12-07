-- manifest: sfy 5018: empresa automática do contato em negócio novo, título pela empresa, padrões de categoria/status/tipo do lead e origem automática legível (pedidos 8, 9, 14, 16 e 17 da cliente)

-- ── Origem automática em palavras ────────────────────────────────────────────
-- "importado" não diz nada a quem vende: abre na base de onde o negócio veio e, quando o RD
-- guardou, na fonte real. O espelho em TypeScript é lib/sfy/origem-legivel.ts.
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
    else coalesce(nullif(btrim(p_source), ''), '')
  end
$$;

create or replace function public.fn_sfy_relatorio_por_origem(
  p_org uuid,
  p_de timestamptz,
  p_ate timestamptz,
  p_incluir_historico boolean default false
) returns table (
  origem text,
  moeda text,
  leads bigint,
  ganhos bigint,
  perdidos bigint,
  valor_ganho_centavos bigint
)
language sql stable
set search_path = public
as $$
  select
    public.fn_sfy_origem_legivel(l.source, l.source_metadata) as origem,
    coalesce(nullif(btrim(l.currency), ''), '') as moeda,
    count(*) as leads,
    count(*) filter (where l.status = 'won') as ganhos,
    count(*) filter (where l.status = 'lost') as perdidos,
    coalesce(sum(l.value_cents) filter (where l.status = 'won'), 0)::bigint as valor_ganho_centavos
  from public.crm_leads l
  where l.organization_id = p_org
    and l.created_at >= p_de and l.created_at < p_ate
    and (p_incluir_historico or not ('historico-em-aberto' = any (l.tags)))
  group by 1, 2
$$;

-- ── Empresa do contato: nunca fica em branco ─────────────────────────────────
-- Regra da cliente: todo negócio tem empresa; pessoa física usa o nome do contato. Quando o
-- contato de um negócio novo ainda não tem empresa, o sistema cria uma com o nome dele. Quem
-- atende troca pela empresa certa no bloco "Empresa" da ficha.
create or replace function public.fn_sfy_garante_empresa_do_contato(p_contato uuid)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_org uuid;
  v_pessoa uuid;
  v_nome text;
  v_empresa uuid;
begin
  if p_contato is null then return null; end if;
  if not exists (select 1 from public.platform_config where chave = 'MODULO_CRM_B2B' and valor = 'ligado') then
    return null;
  end if;
  select c.organization_id, c.person_id,
         nullif(btrim(regexp_replace(coalesce(c.name, c.display_name, c.phone_number, ''), '\s+', ' ', 'g')), '')
    into v_org, v_pessoa, v_nome
    from public.contacts c where c.id = p_contato;
  if v_org is null or v_nome is null then return null; end if;

  if v_pessoa is null then
    insert into public.people (organization_id, full_name, normalized_name)
    values (v_org, left(v_nome, 300), lower(public.unaccent(left(v_nome, 300))))
    returning id into v_pessoa;
    update public.contacts set person_id = v_pessoa where id = p_contato and person_id is null;
  end if;

  select cp.company_id into v_empresa
    from public.company_people cp
   where cp.organization_id = v_org and cp.person_id = v_pessoa
   order by cp.is_primary desc limit 1;
  if v_empresa is null then
    insert into public.companies (organization_id, legal_name, trade_name)
    values (v_org, left(v_nome, 300), left(v_nome, 300))
    returning id into v_empresa;
    insert into public.company_people (organization_id, company_id, person_id, is_primary)
    values (v_org, v_empresa, v_pessoa, true);
  end if;
  return v_empresa;
end;
$$;
revoke all on function public.fn_sfy_garante_empresa_do_contato(uuid) from public, anon, authenticated;
grant execute on function public.fn_sfy_garante_empresa_do_contato(uuid) to service_role;

-- Antes de nascer: padrões dos campos e o título pela empresa que o contato JÁ tem.
create or replace function public.fn_sfy_lead_padroes()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_cf jsonb := coalesce(new.custom_fields, '{}'::jsonb);
  v_form text := coalesce(v_cf->>'formulario_meta', '');
  v_funil text;
  v_empresa text;
begin
  if not exists (select 1 from public.platform_config where chave = 'MODULO_CRM_B2B' and valor = 'ligado') then
    return new;
  end if;
  select p.name into v_funil from public.crm_pipelines p where p.id = new.pipeline_id;

  -- Categoria (Climabrisa x Agro) pelo formulário de origem, quando ninguém informou.
  if coalesce(v_cf->>'categoria', '') = '' and v_form <> '' then
    v_cf := v_cf || jsonb_build_object('categoria', case when v_form ilike '%agro%' then 'Climabrisa Agro' else 'Climabrisa' end);
  end if;
  if coalesce(v_cf->>'status_lead', '') = '' then
    v_cf := v_cf || jsonb_build_object('status_lead', 'Novo');
  end if;
  if coalesce(v_cf->>'tipo_lead', '') = '' then
    v_cf := v_cf || jsonb_build_object('tipo_lead', case when v_funil ilike 'Candidatos%' then 'Candidato a representante' else 'Cliente' end);
  end if;
  new.custom_fields := v_cf;

  -- Título = nome da empresa, quando o contato já tem uma.
  if new.contact_id is not null then
    select coalesce(nullif(btrim(e.trade_name), ''), nullif(btrim(e.legal_name), '')) into v_empresa
      from public.contacts c
      join public.company_people cp on cp.person_id = c.person_id and cp.organization_id = c.organization_id
      join public.companies e on e.id = cp.company_id
     where c.id = new.contact_id
     order by cp.is_primary desc limit 1;
    if v_empresa is not null and length(v_empresa) >= 2 then
      new.title := left(v_empresa, 200);
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_sfy_lead_padroes on public.crm_leads;
create trigger trg_sfy_lead_padroes
  before insert on public.crm_leads
  for each row execute function public.fn_sfy_lead_padroes();

-- Depois de nascer (ou de trocar o contato): garante a empresa do contato.
create or replace function public.fn_sfy_lead_garante_empresa()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if new.contact_id is not null then
    perform public.fn_sfy_garante_empresa_do_contato(new.contact_id);
  end if;
  return null;
end;
$$;

drop trigger if exists trg_sfy_lead_garante_empresa on public.crm_leads;
create trigger trg_sfy_lead_garante_empresa
  after insert or update of contact_id on public.crm_leads
  for each row execute function public.fn_sfy_lead_garante_empresa();
