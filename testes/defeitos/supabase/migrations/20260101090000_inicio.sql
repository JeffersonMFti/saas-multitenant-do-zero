-- Projeto de mentira, com defeitos de propósito. Não copie nada daqui.
-- No fim de cada linha com defeito está o nome da regra que o conferidor precisa acusar.

create table public.empresas (
  id uuid primary key default gen_random_uuid(),
  nome text not null
);
alter table public.empresas enable row level security;
create policy empresas_ler on public.empresas for select to authenticated
  using (id in (select privado.empresas_onde_sou('dono')));
grant select on public.empresas to authenticated;

create table public.clientes ( -- defeito: tabela-sem-rls; aviso: sem-teste-de-isolamento
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid not null references public.empresas (id),
  nome text not null,
  criado_em timestamp not null default now(), -- defeito: data-sem-fuso
  visto_em timestamp(0) without time zone -- defeito: data-sem-fuso
);
grant select on public.clientes to authenticated;

create table public.vendas ( -- defeito: tabela-sem-grant
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid not null references public.empresas (id),
  valor float not null, -- defeito: dinheiro-quebrado
  desconto real, -- defeito: dinheiro-quebrado
  total double precision, -- defeito: dinheiro-quebrado
  frete money -- defeito: dinheiro-quebrado
);
alter table public.vendas enable row level security; -- defeito: rls-sem-politica

create table public.tarefas ( -- defeito: tabela-sem-empresa
  id uuid primary key default gen_random_uuid(),
  titulo text not null
);
alter table public.tarefas enable row level security;
create policy tarefas_ler on public.tarefas for select to authenticated using (true); -- defeito: politica-aberta
grant select on public.tarefas to authenticated;

-- A RLS desta tabela só chega na migration seguinte: ela fica aberta no meio do caminho.
create table public.agenda ( -- aviso: tabela-sem-rls
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid not null references public.empresas (id)
);
grant select on public.agenda to authenticated;

-- conferir: ok tabela-sem-empresa defeito: excecao-invalida
create table public.planos ( -- defeito: tabela-sem-empresa
  id uuid primary key default gen_random_uuid()
);
alter table public.planos enable row level security;
create policy planos_ler on public.planos for select to authenticated using (id is not null);
grant select on public.planos to authenticated;
