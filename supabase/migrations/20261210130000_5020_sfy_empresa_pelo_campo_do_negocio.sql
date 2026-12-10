-- manifest: sfy 5020: o campo "empresa" do negócio (digitado na criação, na ficha ou gravado pela IA) liga a empresa ao contato e vira o título (3ª rodada da Mariana, pedido 8)
--
-- Regra da cliente (10/12/2026): contato e empresa são obrigatórios na criação do negócio, e a IA
-- pergunta o nome da empresa. O nome chega no campo personalizado `empresa` do negócio. Aqui:
--   1. acha a empresa da organização com o mesmo nome (sem diferenciar maiúsculas e acentos) ou cria;
--   2. liga essa empresa ao contato como a principal (sai a ligação anterior, como na rota
--      /api/v1/sfy/empresa-do-contato faz);
--   3. o título dos negócios do contato vira o nome da empresa.
-- O "nome do contato como empresa" (5018) continua só como reserva para o que chega sem empresa
-- (formulário da Meta, webhook). Este gatilho roda antes dele (ordem alfabética), então quando o
-- campo vem preenchido a reserva não cria nada.

create or replace function public.fn_sfy_liga_empresa_por_nome(p_contato uuid, p_nome text)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_org uuid;
  v_pessoa uuid;
  v_contato_nome text;
  v_nome text := nullif(btrim(regexp_replace(coalesce(p_nome, ''), '\s+', ' ', 'g')), '');
  v_empresa uuid;
begin
  if p_contato is null or v_nome is null or length(v_nome) < 2 then return null; end if;
  if not exists (select 1 from public.platform_config where chave = 'MODULO_CRM_B2B' and valor = 'ligado') then
    return null;
  end if;
  v_nome := left(v_nome, 300);

  select c.organization_id, c.person_id,
         nullif(btrim(regexp_replace(coalesce(c.name, c.display_name, c.phone_number, ''), '\s+', ' ', 'g')), '')
    into v_org, v_pessoa, v_contato_nome
    from public.contacts c where c.id = p_contato;
  if v_org is null then return null; end if;

  if v_pessoa is null then
    insert into public.people (organization_id, full_name, normalized_name)
    values (v_org, left(coalesce(v_contato_nome, v_nome), 300), lower(public.unaccent(left(coalesce(v_contato_nome, v_nome), 300))))
    returning id into v_pessoa;
    update public.contacts set person_id = v_pessoa where id = p_contato and person_id is null;
  end if;

  -- Já ligada a uma empresa com este nome? Nada a trocar.
  select cp.company_id into v_empresa
    from public.company_people cp
    join public.companies e on e.id = cp.company_id
   where cp.organization_id = v_org and cp.person_id = v_pessoa
     and lower(public.unaccent(coalesce(nullif(btrim(e.trade_name), ''), e.legal_name, ''))) = lower(public.unaccent(v_nome))
   limit 1;

  if v_empresa is null then
    select e.id into v_empresa
      from public.companies e
     where e.organization_id = v_org
       and lower(public.unaccent(coalesce(nullif(btrim(e.trade_name), ''), e.legal_name, ''))) = lower(public.unaccent(v_nome))
     order by e.created_at
     limit 1;
    if v_empresa is null then
      insert into public.companies (organization_id, legal_name, trade_name)
      values (v_org, v_nome, v_nome)
      returning id into v_empresa;
    end if;
    delete from public.company_people
     where organization_id = v_org and person_id = v_pessoa and company_id <> v_empresa;
    insert into public.company_people (organization_id, company_id, person_id, is_primary)
    values (v_org, v_empresa, v_pessoa, true)
    on conflict (company_id, person_id) do update set is_primary = true;
  end if;

  update public.crm_leads
     set title = left(v_nome, 200)
   where organization_id = v_org and contact_id = p_contato
     and title is distinct from left(v_nome, 200);
  return v_empresa;
end;
$$;

revoke all on function public.fn_sfy_liga_empresa_por_nome(uuid, text) from public, anon, authenticated;
grant execute on function public.fn_sfy_liga_empresa_por_nome(uuid, text) to service_role;

create or replace function public.fn_sfy_lead_empresa_do_campo()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if new.contact_id is not null
     and coalesce(btrim(new.custom_fields->>'empresa'), '') <> ''
     and (tg_op = 'INSERT'
          or coalesce(old.custom_fields->>'empresa', '') is distinct from coalesce(new.custom_fields->>'empresa', '')
          or old.contact_id is distinct from new.contact_id) then
    perform public.fn_sfy_liga_empresa_por_nome(new.contact_id, new.custom_fields->>'empresa');
  end if;
  return null;
end;
$$;

drop trigger if exists trg_sfy_lead_empresa_do_campo on public.crm_leads;
create trigger trg_sfy_lead_empresa_do_campo
  after insert or update of custom_fields, contact_id on public.crm_leads
  for each row execute function public.fn_sfy_lead_empresa_do_campo();
