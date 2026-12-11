-- manifest: sfy 5021: negócio na fase Desqualificado fica sem parceiro e sem supervisor (3ª rodada da Mariana, pedido 17)
--
-- Regra da cliente (11/12/2026): funis Vendas e Peças com as fases Desqualificado / Em negociação
-- por supervisor / Em negociação por representante / Aguardando faturamento / Ganho / Perdido.
-- Na fase Desqualificado o negócio não tem parceiro nem supervisor, então nenhum aviso sai para eles.
-- Aqui: ao criar o negócio ou mudar de fase para uma fase cujo nome começa com "Desqualificad",
-- os campos `parceiro_responsavel` e `supervisor` saem de `custom_fields`. O dono do negócio fica.

create or replace function public.fn_sfy_desqualificado_sem_parceiro()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if new.stage_id is null then
    return new;
  end if;
  if tg_op = 'UPDATE' and new.stage_id is not distinct from old.stage_id then
    return new;
  end if;
  if exists (
    select 1 from public.crm_stages s
    where s.id = new.stage_id and s.name ilike 'desqualificad%'
  ) then
    new.custom_fields := coalesce(new.custom_fields, '{}'::jsonb) - 'parceiro_responsavel' - 'supervisor';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_sfy_desqualificado_sem_parceiro on public.crm_leads;
create trigger trg_sfy_desqualificado_sem_parceiro
  before insert or update of stage_id on public.crm_leads
  for each row execute function public.fn_sfy_desqualificado_sem_parceiro();
