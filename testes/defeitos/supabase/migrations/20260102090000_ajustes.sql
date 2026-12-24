-- Projeto de mentira, com defeitos de propósito. Não copie nada daqui.

alter table public.agenda enable row level security;
create policy agenda_ler on public.agenda for select to authenticated
  using (empresa_id in (select privado.empresas_onde_sou('dono')));

create table public.recados (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid not null references public.empresas (id),
  texto text not null
);
alter table public.recados enable row level security;
grant select, insert, update, delete on public.recados to authenticated;
grant insert on public.recados to anon;

create policy recados_ler on public.recados for select to authenticated -- defeito: politica-aberta
  using ((select auth.uid()) is not null);
create policy recados_criar on public.recados for insert to anon -- defeito: politica-aberta
  with check (empresa_id is not null);
create policy recados_alterar on public.recados for update to authenticated -- defeito: politica-aberta
  using (empresa_id in (select privado.empresas_onde_sou('dono')))
  with check (true);
create policy recados_apagar on public.recados for delete to authenticated -- defeito: politica-aberta
  using (empresa_id::text = auth.jwt() -> 'user_metadata' ->> 'empresa_id');
create policy contratos_ler on storage.objects for select to authenticated -- defeito: politica-aberta
  using (bucket_id = 'contratos');

-- A tela ficou vazia e alguém desligou a proteção.
alter table public.empresas disable row level security; -- defeito: tabela-sem-rls

create function public.total_de_vendas(p_empresa uuid) returns numeric -- defeito: funcao-sem-search-path, funcao-sem-revoke
language sql security definer as $$
  select sum(total) from public.vendas where empresa_id = p_empresa
$$;

-- Tirou de public e esqueceu do anon, que em projeto antigo ganha a permissão por conta própria.
create function public.apagar_empresa(p_empresa uuid) returns void -- defeito: funcao-sem-revoke
language sql security definer set search_path = '' as $$
  delete from public.empresas where id = p_empresa
$$;
revoke all on function public.apagar_empresa(uuid) from public;

create view public.resumo_do_mes as -- defeito: view-fura-rls
  select empresa_id, count(*) as vendas from public.vendas group by empresa_id;

-- conferir: ok regra-que-nao-existe (inventei este nome) defeito: excecao-invalida
alter table public.vendas add column pago_em timestamp; -- defeito: data-sem-fuso
