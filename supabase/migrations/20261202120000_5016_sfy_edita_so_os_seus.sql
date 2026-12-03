-- manifest: sfy (fork Sales for You, pedido da Mariana 02/12/2026): perfil comercial "vê todos, edita só os seus". Nova coluna `edita_so_os_seus` em `sfy_permissoes_do_membro` e gatilho em `crm_leads` que recusa (42501, `sfy_edit_own_only`) a alteração de negócio de outro dono feita por ATENDENTE com a chave ligada. Gerente, admin e escritas sem usuário (automações, service role) passam. Desligada por padrão: sem a chave, nada muda.
alter table public.sfy_permissoes_do_membro
  add column if not exists edita_so_os_seus boolean not null default false;

comment on column public.sfy_permissoes_do_membro.edita_so_os_seus is
  'sfy (5016): o atendente só altera negócios dos quais é dono (owner_user_id), mesmo vendo todos. Aplicado pelo gatilho trg_zz_sfy_edita_so_os_seus.';

create or replace function public.fn_sfy_edita_so_os_seus(p_org uuid)
returns boolean
language sql stable security definer
set search_path = public
as $$
  select exists (
    select 1 from public.sfy_permissoes_do_membro p
     where p.organization_id = p_org
       and p.organization_id in (select public.fn_user_org_ids())
       and p.user_id = auth.uid()
       and p.edita_so_os_seus
  );
$$;
revoke all on function public.fn_sfy_edita_so_os_seus(uuid) from public, anon, authenticated;
grant execute on function public.fn_sfy_edita_so_os_seus(uuid) to service_role;

create or replace function public.fn_sfy_guarda_edita_so_os_seus()
returns trigger
language plpgsql security definer
set search_path = public
as $$
begin
  -- Escrita sem usuário (service role: automações, workers, integrações).
  if auth.uid() is null then
    return new;
  end if;
  if old.owner_user_id is not distinct from auth.uid() then
    return new;
  end if;
  if public.fn_is_platform_admin_full() or public.fn_role_at_least(old.organization_id, 'manager') then
    return new;
  end if;
  if not public.fn_sfy_edita_so_os_seus(old.organization_id) then
    return new;
  end if;
  raise exception 'sfy_edit_own_only'
    using errcode = '42501',
          hint = 'Você pode ver este negócio, mas só o responsável por ele pode alterá-lo.';
end;
$$;
revoke all on function public.fn_sfy_guarda_edita_so_os_seus() from public;
revoke execute on function public.fn_sfy_guarda_edita_so_os_seus() from anon;
grant execute on function public.fn_sfy_guarda_edita_so_os_seus() to authenticated, service_role;

drop trigger if exists trg_zz_sfy_edita_so_os_seus on public.crm_leads;
create trigger trg_zz_sfy_edita_so_os_seus
  before update on public.crm_leads
  for each row execute function public.fn_sfy_guarda_edita_so_os_seus();

notify pgrst, 'reload schema';
