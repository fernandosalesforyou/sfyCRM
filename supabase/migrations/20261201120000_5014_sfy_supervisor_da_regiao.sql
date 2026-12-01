-- manifest: sfy 5014: localidade sem representante vai ao supervisor da região (quem cobre mais cidades no estado)
CREATE OR REPLACE FUNCTION public.fn_sfy_escolher_destino(p_org uuid, p_categoria text, p_cidade text, p_uf text, p_simular boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_cidade text := public.fn_sfy_normaliza_cidade(p_cidade);
  v_uf text := upper(btrim(coalesce(p_uf, '')));
  v_cat text := lower(btrim(coalesce(p_categoria, '')));
  v_extra jsonb := jsonb_build_object('simulacao', coalesce(p_simular, false));
  v_sup public.sfy_supervisores%rowtype;
  v_par public.sfy_parceiros%rowtype;
  v_candidatos int;
  v_elegiveis jsonb;
begin
  if v_cat not in ('climabrisa', 'agro') then
    return jsonb_build_object('motivo', 'sem_destino', 'detalhe', 'categoria_invalida') || v_extra;
  end if;

  -- Agro: supervisor pelo estado, sem parceiro.
  if v_cat = 'agro' then
    select * into v_sup from public.sfy_supervisores
     where organization_id = p_org and categoria = 'agro' and ativo and v_uf = any (ufs)
     order by nome limit 1;
    if not found then
      select * into v_sup from public.sfy_supervisores
       where organization_id = p_org and categoria = 'agro' and ativo and padrao
       order by nome limit 1;
    end if;
    if not found then
      return jsonb_build_object('motivo', 'sem_destino', 'detalhe', 'agro_sem_supervisor') || v_extra;
    end if;
    return jsonb_build_object(
      'motivo', 'agro_por_uf', 'etapa', 'supervisor',
      'supervisor_id', v_sup.id, 'supervisor_nome', v_sup.nome, 'supervisor_user_id', v_sup.user_id) || v_extra;
  end if;

  if v_cidade = '' or v_uf !~ '^[A-Z]{2}$' then
    return jsonb_build_object('motivo', 'sem_destino', 'detalhe', 'cidade_ou_uf_ausente') || v_extra;
  end if;

  -- Climabrisa: parceiros ativos, certificados e recebendo, com como ser avisados, que atendem a cidade.
  select count(*),
         jsonb_agg(jsonb_build_object('codigo', x.codigo, 'nome', x.nome)
                   order by x.ultimo_recebimento_em asc nulls first, x.codigo asc)
    into v_candidatos, v_elegiveis
    from (
      select p.codigo, p.nome, p.ultimo_recebimento_em
        from public.sfy_parceiro_cidades c
        join public.sfy_parceiros p on p.id = c.parceiro_id
       where c.organization_id = p_org and c.uf = v_uf and c.cidade_norm = v_cidade
         and p.ativo and p.recebe_leads and p.categoria = 'climabrisa'
         and (coalesce(btrim(p.whatsapp), '') <> '' or coalesce(btrim(p.email), '') <> '')
    ) x;

  if v_candidatos > 0 then
    if p_simular then
      -- Só olha: quem seria o próximo, sem gastar a vez de ninguém.
      select p.* into v_par
        from public.sfy_parceiro_cidades c
        join public.sfy_parceiros p on p.id = c.parceiro_id
       where c.organization_id = p_org and c.uf = v_uf and c.cidade_norm = v_cidade
         and p.ativo and p.recebe_leads and p.categoria = 'climabrisa'
         and (coalesce(btrim(p.whatsapp), '') <> '' or coalesce(btrim(p.email), '') <> '')
       order by p.ultimo_recebimento_em asc nulls first, p.codigo asc
       limit 1;
    else
      -- Quem recebeu há mais tempo (nunca recebeu vem primeiro); trava a linha para dois
      -- negócios simultâneos não caírem no mesmo parceiro.
      select p.* into v_par
        from public.sfy_parceiro_cidades c
        join public.sfy_parceiros p on p.id = c.parceiro_id
       where c.organization_id = p_org and c.uf = v_uf and c.cidade_norm = v_cidade
         and p.ativo and p.recebe_leads and p.categoria = 'climabrisa'
         and (coalesce(btrim(p.whatsapp), '') <> '' or coalesce(btrim(p.email), '') <> '')
       order by p.ultimo_recebimento_em asc nulls first, p.codigo asc
       limit 1
         for update of p skip locked;
      if not found then
        select p.* into v_par
          from public.sfy_parceiro_cidades c
          join public.sfy_parceiros p on p.id = c.parceiro_id
         where c.organization_id = p_org and c.uf = v_uf and c.cidade_norm = v_cidade
           and p.ativo and p.recebe_leads and p.categoria = 'climabrisa'
           and (coalesce(btrim(p.whatsapp), '') <> '' or coalesce(btrim(p.email), '') <> '')
         order by p.ultimo_recebimento_em asc nulls first, p.codigo asc
         limit 1
           for update of p;
      end if;
      update public.sfy_parceiros set ultimo_recebimento_em = clock_timestamp(), updated_at = now()
       where id = v_par.id;
    end if;
    select * into v_sup from public.sfy_supervisores
     where id = v_par.supervisor_id and organization_id = p_org and ativo;
    return jsonb_build_object(
      'motivo', case when v_candidatos = 1 then 'parceiro_unico' else 'rodizio' end,
      'etapa', 'representante',
      'parceiro_id', v_par.id, 'parceiro_codigo', v_par.codigo, 'parceiro_nome', v_par.nome,
      'supervisor_id', v_sup.id, 'supervisor_nome', v_sup.nome, 'supervisor_user_id', v_sup.user_id,
      'elegiveis', v_elegiveis) || v_extra;
  end if;

  -- Sem parceiro elegível na cidade: supervisor da cidade (refeito por fn_sfy_recalcular_cidades_supervisor).
  select s.* into v_sup
    from public.sfy_cidade_supervisor cs
    join public.sfy_supervisores s on s.id = cs.supervisor_id
   where cs.organization_id = p_org and cs.uf = v_uf and cs.cidade_norm = v_cidade and s.ativo;
  if found then
    return jsonb_build_object(
      'motivo', 'supervisor_da_cidade', 'etapa', 'supervisor',
      'supervisor_id', v_sup.id, 'supervisor_nome', v_sup.nome, 'supervisor_user_id', v_sup.user_id) || v_extra;
  end if;

  -- Localidade sem representante e fora das tabelas: o supervisor da região, ou seja, quem cobre
  -- mais cidades naquele estado (decisão da cliente, 01/12/2026).
  select s.* into v_sup
    from public.sfy_cidade_supervisor cs
    join public.sfy_supervisores s on s.id = cs.supervisor_id
   where cs.organization_id = p_org and cs.uf = v_uf and s.ativo and s.categoria = 'climabrisa'
   group by s.id
   order by count(*) desc, s.nome
   limit 1;
  if found then
    return jsonb_build_object(
      'motivo', 'supervisor_da_regiao', 'etapa', 'supervisor',
      'supervisor_id', v_sup.id, 'supervisor_nome', v_sup.nome, 'supervisor_user_id', v_sup.user_id) || v_extra;
  end if;

  -- Cidade fora de todas as tabelas: o supervisor padrão da Climabrisa, se houver.
  select * into v_sup from public.sfy_supervisores
   where organization_id = p_org and categoria = 'climabrisa' and ativo and padrao
   order by nome limit 1;
  if found then
    return jsonb_build_object(
      'motivo', 'supervisor_padrao', 'etapa', 'supervisor',
      'supervisor_id', v_sup.id, 'supervisor_nome', v_sup.nome, 'supervisor_user_id', v_sup.user_id) || v_extra;
  end if;

  return jsonb_build_object('motivo', 'sem_destino', 'detalhe', 'cidade_sem_cobertura') || v_extra;
end;
$function$;
