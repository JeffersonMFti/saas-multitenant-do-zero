-- A fundação de um sistema usado por várias empresas. Supabase, Postgres 15 ou mais novo.
--
-- Cole como a primeira migration do projeto (migration é um arquivo que muda o banco, um passo por vez):
--   supabase/migrations/<ano mês dia hora minuto segundo>_fundacao.sql
-- Depois de publicada, este arquivo não muda mais. Quem já rodou não roda de novo: toda mudança é uma
-- migration nova.
--
-- O que ela garante:
--   1. cada empresa vê e mexe só no que é dela, e quem confere é o banco, não a tela;
--   2. três papéis: dono, gestor e atendente, e a empresa nunca fica sem dono;
--   3. dinheiro em centavos, data com fuso, aviso repetido que conta uma vez, e uma fila de envio que
--      não manda a mesma mensagem duas vezes.
--
-- RLS (row level security) é a regra do banco que decide, linha por linha, quem vê o quê.


-- ============================================================ 1. Um esquema que a API não mostra

-- A API do Supabase publica o esquema `public`. As funções que guardam a segurança moram fora dele.
create schema if not exists privado;
revoke all on schema privado from public;
grant usage on schema privado to authenticated;

-- Uma linha não muda de empresa. Sem isto, quem participa de duas empresas levaria os dados de uma para a outra.
create function privado.empresa_nao_muda() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.empresa_id is distinct from old.empresa_id then
    raise exception 'A linha não muda de empresa.'
      using errcode = '23514', hint = 'Crie uma linha nova na outra empresa.';
  end if;
  return new;
end $$;


-- ============================================================ 2. Empresas

create table public.empresas (
  id uuid primary key default gen_random_uuid(),
  nome text not null check (length(trim(nome)) between 1 and 120),
  -- O fuso diz quando começa o "hoje" e o "este mês" desta empresa.
  fuso text not null default 'America/Sao_Paulo',
  criado_em timestamptz not null default now()
);

-- "UTC-3" parece certo, mas o Postgres lê ao contrário e soma três horas. Só vale nome da lista oficial.
create function privado.conferir_fuso() returns trigger
language plpgsql set search_path = '' as $$
begin
  if not exists (select 1 from pg_catalog.pg_timezone_names z where z.name = new.fuso) then
    raise exception 'Fuso desconhecido: "%". Use um nome como America/Sao_Paulo.', new.fuso
      using errcode = '22023';
  end if;
  return new;
end $$;

create trigger conferir_fuso before insert or update of fuso on public.empresas
  for each row execute function privado.conferir_fuso();


-- ============================================================ 3. Membros: quem é de qual empresa, e com que papel

create table public.membros (
  empresa_id uuid not null references public.empresas (id) on delete cascade,
  usuario_id uuid not null references auth.users (id) on delete cascade,
  papel text not null check (papel in ('dono', 'gestor', 'atendente')),
  criado_em timestamptz not null default now(),
  primary key (empresa_id, usuario_id)
);
create index membros_por_usuario on public.membros (usuario_id);

create trigger empresa_nao_muda before update on public.membros
  for each row execute function privado.empresa_nao_muda();

-- As empresas em que a pessoa logada tem um destes papéis. É a pergunta que as políticas fazem.
--
-- `security definer` roda com o poder de quem criou a função. Aqui é preciso: a regra da tabela membros
-- consulta a própria tabela membros, e sem isso ela chamaria a si mesma sem parar. Função assim pede dois
-- cuidados: `search_path` fixo, para ninguém trocar uma tabela por outra de mesmo nome, e `revoke`, porque
-- o Postgres deixa qualquer um chamar função nova.
--
-- O papel vem da tabela, nunca do token nem da tela. O token continua dizendo "dono" depois do rebaixamento.
create function privado.empresas_onde_sou(variadic p_papeis text[]) returns setof uuid
language sql stable security definer set search_path = '' as $$
  select m.empresa_id from public.membros m
   where m.usuario_id = (select auth.uid()) and m.papel = any (p_papeis)
$$;
revoke all on function privado.empresas_onde_sou(text[]) from public, anon;
grant execute on function privado.empresas_onde_sou(text[]) to authenticated;

-- A empresa precisa sempre de um dono, ou ninguém mais consegue administrar.
create function privado.proteger_ultimo_dono() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if old.papel = 'dono' and (tg_op = 'DELETE' or new.papel <> 'dono') then
    -- Segura a linha da empresa: se dois donos saem no mesmo instante, o segundo espera o primeiro terminar.
    perform 1 from public.empresas e where e.id = old.empresa_id for update;
    -- Se a empresa já não existe, é ela inteira que está sendo apagada, e pode seguir.
    if found and not exists (
      select 1 from public.membros m
       where m.empresa_id = old.empresa_id and m.papel = 'dono' and m.usuario_id <> old.usuario_id
    ) then
      raise exception 'A empresa precisa de pelo menos um dono.'
        using errcode = '23514', hint = 'Passe o papel de dono para outra pessoa antes.';
    end if;
  end if;
  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end $$;
revoke all on function privado.proteger_ultimo_dono() from public, anon;

create trigger proteger_ultimo_dono before update or delete on public.membros
  for each row execute function privado.proteger_ultimo_dono();


-- ------------------------------------------------------------ quem vê e mexe em empresas e membros

-- São duas portas, e as duas precisam abrir: o `grant` diz se o papel entra na tabela, e a política
-- (policy) diz em quais linhas. `anon` é quem não entrou na conta: não recebe nada, em tabela nenhuma.
-- O `revoke` primeiro deixa o resultado igual em projeto antigo, que abria tabela nova sozinho.
--
-- `(select funcao())` em vez de `funcao()`: assim o banco calcula uma vez por consulta, não uma por linha.

alter table public.empresas enable row level security;
revoke all on public.empresas from public, anon, authenticated;
grant select on public.empresas to authenticated;
grant update (nome, fuso) on public.empresas to authenticated;
grant select, insert, update, delete on public.empresas to service_role;

create policy empresas_ler on public.empresas for select to authenticated
  using (id in (select privado.empresas_onde_sou('dono', 'gestor', 'atendente')));
create policy empresas_alterar on public.empresas for update to authenticated
  using (id in (select privado.empresas_onde_sou('dono')))
  with check (id in (select privado.empresas_onde_sou('dono')));

alter table public.membros enable row level security;
revoke all on public.membros from public, anon, authenticated;
grant select, insert, delete on public.membros to authenticated;
grant update (papel) on public.membros to authenticated;
grant select, insert, update, delete on public.membros to service_role;

create policy membros_ler on public.membros for select to authenticated
  using (empresa_id in (select privado.empresas_onde_sou('dono', 'gestor', 'atendente')));
-- O dono coloca gente em qualquer papel. O gestor, só atendente: senão ele criaria um dono e mandaria em tudo.
-- Isto é provisório: quando a equipe ganhar convite, esta política sai, e ninguém mais entra sem aceitar.
create policy membros_criar on public.membros for insert to authenticated
  with check (
    empresa_id in (select privado.empresas_onde_sou('dono'))
    or (papel = 'atendente' and empresa_id in (select privado.empresas_onde_sou('gestor')))
  );
create policy membros_alterar on public.membros for update to authenticated
  using (empresa_id in (select privado.empresas_onde_sou('dono')))
  with check (empresa_id in (select privado.empresas_onde_sou('dono')));
-- Qualquer pessoa pode sair por conta própria. O último dono não: quem segura é o gatilho ali em cima.
create policy membros_apagar on public.membros for delete to authenticated
  using (
    usuario_id = (select auth.uid())
    or empresa_id in (select privado.empresas_onde_sou('dono'))
    or (papel = 'atendente' and empresa_id in (select privado.empresas_onde_sou('gestor')))
  );

-- A única porta para quem entrou na conta criar empresa. Quem chama vira o dono, e as duas linhas nascem juntas
-- ou não nascem.
-- O Security Advisor do Supabase avisa que esta função é `security definer`. É de propósito: ela confere
-- quem chama e faz uma coisa só.
create function public.criar_empresa(p_nome text, p_fuso text default 'America/Sao_Paulo') returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  quem uuid := auth.uid();
  nova uuid;
begin
  if quem is null then
    raise exception 'Entre na sua conta antes de criar uma empresa.' using errcode = '42501';
  end if;
  insert into public.empresas (nome, fuso) values (p_nome, p_fuso) returning id into nova;
  insert into public.membros (empresa_id, usuario_id, papel) values (nova, quem, 'dono');
  return nova;
end $$;
revoke all on function public.criar_empresa(text, text) from public, anon;
grant execute on function public.criar_empresa(text, text) to authenticated;


-- ============================================================ 4. Contatos

create table public.contatos (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid not null references public.empresas (id) on delete cascade,
  nome text not null check (length(trim(nome)) between 1 and 200),
  -- Só números, com o código do país. O mesmo telefone escrito de dois jeitos viraria duas pessoas.
  telefone text check (telefone ~ '^[1-9][0-9]{7,14}$'),
  email text,
  -- Detalhe de cada ramo é dado, não coluna: {"convenio": "..."} na clínica, {"placa": "..."} na oficina.
  -- Assim o código continua um só para todas as empresas.
  campos jsonb not null default '{}' check (jsonb_typeof(campos) = 'object'),
  -- A pessoa pediu para não receber mais. Vale para todos os canais: quem confere é a fila de envio.
  nao_enviar_desde timestamptz,
  criado_em timestamptz not null default now(),
  -- O par que as outras tabelas usam para apontar para cá sem errar de empresa.
  unique (empresa_id, id),
  -- Único por empresa, nunca no sistema todo: a mesma pessoa pode ser cliente de duas empresas suas.
  unique (empresa_id, telefone)
);

create trigger empresa_nao_muda before update on public.contatos
  for each row execute function privado.empresa_nao_muda();

alter table public.contatos enable row level security;
revoke all on public.contatos from public, anon, authenticated;
grant select, insert, update, delete on public.contatos to authenticated, service_role;

create policy contatos_ler on public.contatos for select to authenticated
  using (empresa_id in (select privado.empresas_onde_sou('dono', 'gestor', 'atendente')));
create policy contatos_criar on public.contatos for insert to authenticated
  with check (empresa_id in (select privado.empresas_onde_sou('dono', 'gestor', 'atendente')));
create policy contatos_alterar on public.contatos for update to authenticated
  using (empresa_id in (select privado.empresas_onde_sou('dono', 'gestor', 'atendente')))
  with check (empresa_id in (select privado.empresas_onde_sou('dono', 'gestor', 'atendente')));
create policy contatos_apagar on public.contatos for delete to authenticated
  using (empresa_id in (select privado.empresas_onde_sou('dono', 'gestor')));


-- ============================================================ 5. Negócios

create table public.negocios (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid not null references public.empresas (id) on delete cascade,
  contato_id uuid not null,
  responsavel_id uuid,
  titulo text not null check (length(trim(titulo)) between 1 and 200),
  -- Centavos inteiros: R$ 19,90 é 1990. Número com vírgula arredonda e a soma não fecha.
  -- Copie o preço para cá na hora da venda. Se ele for lido da tabela de preços depois, o reajuste de
  -- amanhã muda a venda de ontem.
  valor_centavos bigint not null default 0 check (valor_centavos >= 0),
  situacao text not null default 'aberto' check (situacao in ('aberto', 'ganho', 'perdido')),
  fechado_em timestamptz,
  campos jsonb not null default '{}' check (jsonb_typeof(campos) = 'object'),
  criado_em timestamptz not null default now(),
  unique (empresa_id, id),
  -- Chave composta: o contato tem de ser da MESMA empresa. Com `references contatos (id)`, um negócio da
  -- empresa A poderia apontar para um contato da B.
  -- Sem `on delete`: apagar um contato que tem negócio dá erro, em vez de apagar a venda junto.
  foreign key (empresa_id, contato_id) references public.contatos (empresa_id, id),
  -- Saiu da equipe? O negócio fica, sem responsável. O nome da coluna no fim é o que impede o banco de
  -- apagar também a empresa da linha.
  foreign key (empresa_id, responsavel_id) references public.membros (empresa_id, usuario_id)
    on delete set null (responsavel_id)
);
create index negocios_por_contato on public.negocios (empresa_id, contato_id);
create index negocios_por_responsavel on public.negocios (empresa_id, responsavel_id);

create trigger empresa_nao_muda before update on public.negocios
  for each row execute function privado.empresa_nao_muda();

-- A data da venda decide em que mês o dinheiro entra. Quem carimba é o banco, e o que a tela mandar é ignorado.
create function privado.carimbar_fechamento() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.situacao = 'aberto' then
    new.fechado_em := null;
  elsif tg_op = 'UPDATE' and new.situacao = old.situacao then
    new.fechado_em := old.fechado_em;
  else
    new.fechado_em := now();
  end if;
  return new;
end $$;

create trigger carimbar_fechamento before insert or update on public.negocios
  for each row execute function privado.carimbar_fechamento();

alter table public.negocios enable row level security;
revoke all on public.negocios from public, anon, authenticated;
grant select, insert, update, delete on public.negocios to authenticated, service_role;

create policy negocios_ler on public.negocios for select to authenticated
  using (empresa_id in (select privado.empresas_onde_sou('dono', 'gestor', 'atendente')));
create policy negocios_criar on public.negocios for insert to authenticated
  with check (empresa_id in (select privado.empresas_onde_sou('dono', 'gestor', 'atendente')));
create policy negocios_alterar on public.negocios for update to authenticated
  using (empresa_id in (select privado.empresas_onde_sou('dono', 'gestor', 'atendente')))
  with check (empresa_id in (select privado.empresas_onde_sou('dono', 'gestor', 'atendente')));
create policy negocios_apagar on public.negocios for delete to authenticated
  using (empresa_id in (select privado.empresas_onde_sou('dono', 'gestor')));


-- ============================================================ 6. "Hoje" e "este mês" no relógio da empresa

-- O servidor vive em outro fuso (UTC). Às 21h em São Paulo, para ele já é amanhã.
create function public.hoje_da_empresa(p_empresa uuid) returns date
language sql stable set search_path = '' as $$
  select (now() at time zone e.fuso)::date from public.empresas e where e.id = p_empresa
$$;

-- O instante em que um dia começa para a empresa. Um período é sempre "do começo do primeiro dia até antes
-- do começo do dia seguinte ao último".
create function public.inicio_do_dia(p_empresa uuid, p_dia date) returns timestamptz
language sql stable set search_path = '' as $$
  select p_dia::timestamp at time zone e.fuso from public.empresas e where e.id = p_empresa
$$;

revoke all on function public.hoje_da_empresa(uuid), public.inicio_do_dia(uuid, date) from public, anon;
grant execute on function public.hoje_da_empresa(uuid), public.inicio_do_dia(uuid, date)
  to authenticated, service_role;


-- ============================================================ 7. Avisos que chegam de outros sistemas

-- Webhook é o aviso que outro sistema manda para o seu: "chegou mensagem", "o pagamento caiu".
-- O mesmo aviso chega mais de uma vez, e isso é normal. A trava `unique` faz ele contar uma vez só.
create table public.eventos_recebidos (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid not null references public.empresas (id) on delete cascade,
  origem text not null check (origem <> ''),
  -- O número que o outro sistema deu ao aviso. Vazio não serve: todos os avisos pareceriam o mesmo.
  id_externo text not null check (id_externo <> ''),
  corpo jsonb not null,
  recebido_em timestamptz not null default now(),
  -- Recebido não é resolvido. Enquanto `resolvido_em` for nulo, ainda há trabalho a fazer.
  tentativas integer not null default 0,
  pego_em timestamptz,
  resolvido_em timestamptz,
  ultimo_erro text,
  unique (empresa_id, origem, id_externo)
);
create index eventos_por_resolver on public.eventos_recebidos (recebido_em) where resolvido_em is null;

create trigger empresa_nao_muda before update on public.eventos_recebidos
  for each row execute function privado.empresa_nao_muda();

alter table public.eventos_recebidos enable row level security;
revoke all on public.eventos_recebidos from public, anon, authenticated;
grant select on public.eventos_recebidos to authenticated;
grant select, insert, update, delete on public.eventos_recebidos to service_role;

-- Dono e gestor só olham. Quem escreve é o servidor, com a chave secreta, que passa por cima da RLS.
create policy eventos_ler on public.eventos_recebidos for select to authenticated
  using (empresa_id in (select privado.empresas_onde_sou('dono', 'gestor')));

-- Guarda o aviso. Devolve `true` na primeira vez e `false` se ele já tinha chegado.
-- A rota do webhook confere a assinatura, chama esta função e responde logo. O trabalho vem depois.
create function public.registrar_evento(p_empresa uuid, p_origem text, p_id_externo text, p_corpo jsonb)
returns boolean
language plpgsql set search_path = '' as $$
begin
  insert into public.eventos_recebidos (empresa_id, origem, id_externo, corpo)
  values (p_empresa, p_origem, p_id_externo, p_corpo)
  on conflict (empresa_id, origem, id_externo) do nothing;
  return found;
end $$;

-- Entrega avisos por resolver. Quem foi pego e não terminou em 5 minutos volta, até completar 8 tentativas.
-- Depois disso ele para e fica à vista, para uma pessoa olhar. O lote inteiro precisa caber nos 5 minutos: se demorar
-- mais, a batida seguinte recebe os mesmos avisos. Peça poucos por vez.
-- `skip locked` deixa duas batidas rodarem juntas sem pegar o mesmo aviso.
create function public.pegar_eventos(p_limite integer default 20) returns setof public.eventos_recebidos
language sql set search_path = '' as $$
  with escolhidos as materialized (
    select e.id from public.eventos_recebidos e
     where e.resolvido_em is null and e.tentativas < 8
       and (e.pego_em is null or e.pego_em < now() - interval '5 minutes')
     order by e.recebido_em, e.id
     limit greatest(1, least(coalesce(p_limite, 20), 100))
     for update skip locked
  ), pegos as (
    update public.eventos_recebidos e set pego_em = now(), tentativas = e.tentativas + 1
      from escolhidos x where e.id = x.id
    returning e.*
  )
  select * from pegos order by recebido_em, id
$$;

-- Sem erro, o aviso está resolvido. Com erro, `pego_em` fica como está, e o aviso volta sozinho 5 minutos
-- depois de ter sido pego. Esse respiro dá tempo de o outro lado se recuperar antes de as tentativas acabarem.
create function public.concluir_evento(p_id uuid, p_erro text default null) returns void
language sql set search_path = '' as $$
  update public.eventos_recebidos
     set resolvido_em = case when p_erro is null then now() end, ultimo_erro = p_erro
   where id = p_id and resolvido_em is null
$$;

revoke all on function public.registrar_evento(uuid, text, text, jsonb), public.pegar_eventos(integer),
  public.concluir_evento(uuid, text) from public, anon, authenticated;
grant execute on function public.registrar_evento(uuid, text, text, jsonb), public.pegar_eventos(integer),
  public.concluir_evento(uuid, text) to service_role;


-- ============================================================ 8. Fila de envio

-- Toda mensagem que sai passa por aqui, seja de uma pessoa, de uma automação ou da IA. Uma porta só é o que
-- permite conferir num lugar só quem pediu para parar.
create table public.fila_de_envio (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid not null references public.empresas (id) on delete cascade,
  contato_id uuid not null,
  canal text not null check (canal in ('whatsapp', 'email')),
  texto text not null check (length(trim(texto)) > 0),
  -- Diz QUAL mensagem é esta, por exemplo "lembrete:<id da consulta>". Clique duplo ou automação que roda
  -- duas vezes repetem a chave, e o banco recusa a segunda.
  chave_unica text not null check (chave_unica <> ''),
  -- na_fila    esperando a hora
  -- enviando   o servidor pegou e está mandando agora
  -- enviado    o provedor aceitou. Chegar no celular é outra notícia, que vem depois
  -- falhou     não adianta repetir (número que não existe), ou as tentativas acabaram
  -- incerto    pode ter saído. Uma pessoa confere antes de mandar outra
  -- cancelado  o contato pediu para parar antes de a mensagem sair
  estado text not null default 'na_fila'
    check (estado in ('na_fila', 'enviando', 'enviado', 'falhou', 'incerto', 'cancelado')),
  tentativas integer not null default 0,
  proxima_tentativa_em timestamptz not null default now(),
  pego_em timestamptz,
  enviado_em timestamptz,
  id_no_provedor text,
  ultimo_erro text,
  criado_em timestamptz not null default now(),
  -- Quem entrou primeiro sai primeiro. A hora não basta: gravadas juntas, duas mensagens têm a mesma, e o `id` é sorteado.
  ordem bigint generated always as identity,
  unique (empresa_id, chave_unica),
  -- Aqui `cascade` está certo: quem apaga uma pessoa espera que ela pare de receber mensagem.
  foreign key (empresa_id, contato_id) references public.contatos (empresa_id, id) on delete cascade
);
create index fila_por_hora on public.fila_de_envio (proxima_tentativa_em) where estado = 'na_fila';
create index fila_por_contato on public.fila_de_envio (empresa_id, contato_id);

create trigger empresa_nao_muda before update on public.fila_de_envio
  for each row execute function privado.empresa_nao_muda();

alter table public.fila_de_envio enable row level security;
revoke all on public.fila_de_envio from public, anon, authenticated;
grant select on public.fila_de_envio to authenticated;
-- A tela pede o envio, e só. Estado, tentativas e resultado são do servidor, por isso não estão nesta lista.
grant insert (empresa_id, contato_id, canal, texto, chave_unica, proxima_tentativa_em)
  on public.fila_de_envio to authenticated;
grant select, insert, update, delete on public.fila_de_envio to service_role;

create policy fila_ler on public.fila_de_envio for select to authenticated
  using (empresa_id in (select privado.empresas_onde_sou('dono', 'gestor', 'atendente')));
create policy fila_criar on public.fila_de_envio for insert to authenticated
  with check (empresa_id in (select privado.empresas_onde_sou('dono', 'gestor', 'atendente')));

-- Entrega o próximo lote para o servidor mandar.
create function public.pegar_lote_de_envio(p_limite integer default 20) returns setof public.fila_de_envio
language plpgsql set search_path = '' as $$
begin
  -- Quem pegou e não voltou em 10 minutos caiu no meio do caminho. A mensagem pode ter saído, então ela
  -- não volta sozinha para a fila.
  update public.fila_de_envio
     set estado = 'incerto', ultimo_erro = 'O envio começou e ninguém disse como terminou.'
   where estado = 'enviando' and pego_em < now() - interval '10 minutes';

  -- Pediu para parar depois que a mensagem entrou na fila? Ela não sai, em canal nenhum.
  update public.fila_de_envio f
     set estado = 'cancelado', ultimo_erro = 'O contato pediu para não receber mensagens.'
    from public.contatos c
   where f.estado = 'na_fila' and c.nao_enviar_desde is not null
     and c.empresa_id = f.empresa_id and c.id = f.contato_id;

  -- Rodízio: a primeira de cada empresa, depois a segunda de cada uma. Mil mensagens de uma não seguram o lembrete da
  -- outra, e quem inventa uma data antiga só passa na frente de si mesmo.
  return query
  with na_vez as materialized (
    select f.id, row_number() over (partition by f.empresa_id order by f.proxima_tentativa_em, f.ordem) as vez
      from public.fila_de_envio f
     where f.estado = 'na_fila' and f.proxima_tentativa_em <= now()
  ), escolhidos as materialized (
    select f.id, v.vez from public.fila_de_envio f join na_vez v on v.id = f.id
     where f.estado = 'na_fila' and f.proxima_tentativa_em <= now()
     order by v.vez, f.proxima_tentativa_em, f.ordem
     limit greatest(1, least(coalesce(p_limite, 20), 100))
     for update of f skip locked
  ), pegos as (
    update public.fila_de_envio f
       set estado = 'enviando', pego_em = now(), tentativas = f.tentativas + 1
      from escolhidos x where f.id = x.id
    returning f.*
  )
  select p.* from pegos p join escolhidos x on x.id = p.id order by x.vez, p.proxima_tentativa_em, p.ordem;
end $$;

-- Anota como terminou. O resultado sai de modelos/tentativas.ts: enviado, tentar_de_novo, falhou ou incerto.
-- Devolve `false` quando não havia o que anotar: o envio já terminou, ou ninguém o pegou ainda. Aviso atrasado não
-- muda o que está resolvido.
create function public.registrar_resultado_do_envio(
  p_id uuid,
  p_resultado text,
  p_id_no_provedor text default null,
  p_erro text default null,
  p_quando timestamptz default null
) returns boolean
language plpgsql set search_path = '' as $$
declare
  atual text;
begin
  if p_resultado is null or p_resultado not in ('enviado', 'tentar_de_novo', 'falhou', 'incerto') then
    raise exception 'Resultado desconhecido: "%".', p_resultado using errcode = '22023';
  end if;
  if p_resultado = 'tentar_de_novo' and p_quando is null then
    raise exception 'Diga quando tentar de novo, em p_quando.' using errcode = '22023';
  end if;

  select f.estado into atual from public.fila_de_envio f where f.id = p_id for update;
  if atual = 'incerto' and p_resultado = 'tentar_de_novo' then
    raise exception 'Envio incerto não volta para a fila: ele pode ter saído.'
      using errcode = '22023', hint = 'Confira com o contato. Se não chegou, crie outro envio, com outra chave.';
  end if;

  update public.fila_de_envio
     set estado = case p_resultado when 'tentar_de_novo' then 'na_fila' else p_resultado end,
         enviado_em = case p_resultado when 'enviado' then now() end,
         id_no_provedor = coalesce(p_id_no_provedor, id_no_provedor),
         proxima_tentativa_em = coalesce(p_quando, proxima_tentativa_em),
         ultimo_erro = p_erro
   where id = p_id and (
     estado in ('enviando', 'incerto')
     -- Deu erro, voltou para a fila, e só depois chegou a prova de que tinha saído? Então não sai de novo.
     or (estado = 'na_fila' and tentativas > 0 and p_resultado = 'enviado')
   );
  return found;
end $$;

revoke all on function public.pegar_lote_de_envio(integer),
  public.registrar_resultado_do_envio(uuid, text, text, text, timestamptz) from public, anon, authenticated;
grant execute on function public.pegar_lote_de_envio(integer),
  public.registrar_resultado_do_envio(uuid, text, text, text, timestamptz) to service_role;
