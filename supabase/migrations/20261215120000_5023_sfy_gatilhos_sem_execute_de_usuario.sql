-- manifest: sfy 5023: funções de gatilho do sfy (5016, 5018, 5020) deixam de ser executáveis por usuário logado — gatilho dispara sem EXECUTE
revoke all on function public.fn_sfy_guarda_edita_so_os_seus() from public, anon, authenticated;
revoke all on function public.fn_sfy_lead_empresa_do_campo() from public, anon, authenticated;
revoke all on function public.fn_sfy_lead_garante_empresa() from public, anon, authenticated;
revoke all on function public.fn_sfy_lead_padroes() from public, anon, authenticated;
grant execute on function public.fn_sfy_guarda_edita_so_os_seus() to service_role;
grant execute on function public.fn_sfy_lead_empresa_do_campo() to service_role;
grant execute on function public.fn_sfy_lead_garante_empresa() to service_role;
grant execute on function public.fn_sfy_lead_padroes() to service_role;
