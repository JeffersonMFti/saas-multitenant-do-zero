# Isolamento entre empresas

Leia ao montar a fundação e sempre que for criar tabela, view, função ou lugar para guardar arquivo.

## A ideia

Todas as empresas usam as mesmas tabelas, e cada linha diz de quem é, na coluna `empresa_id`. Quem separa é o
banco. Se a separação morasse nas telas, bastaria uma consulta esquecida, ou alguém chamando a API direto do
navegador, para uma empresa ler os dados da outra.

São quatro travas, e cada uma fecha um buraco que as outras deixam aberto:

| Trava | A pergunta que ela responde | Sem ela |
|---|---|---|
| `grant` (permissão de entrar na tabela) | Quem não fez login entra aqui? | A tabela fica aberta para qualquer um, ou fechada até para a equipe |
| RLS com política (a regra que decide linha por linha) | Quais linhas esta pessoa vê e mexe? | Qualquer pessoa logada lê tudo |
| Chave composta (o vínculo leva a empresa junto) | O contato deste negócio é da mesma empresa? | Um negócio da A aponta para um contato da B |
| Gatilho `empresa_nao_muda` (código que o banco roda sozinho) | A linha pode trocar de empresa? | Quem participa de duas leva dados de uma para a outra |

As políticas da `fundacao.sql` usam sempre a mesma função: `privado.empresas_onde_sou('dono', 'gestor')` devolve
as empresas em que a pessoa logada tem um desses papéis. Ela lê a tabela `membros`, e não o token do login, porque
o token continua dizendo "dono" depois que a pessoa foi rebaixada.

## Receita: tabela nova

Exemplo: a agenda. Troque os nomes, mantenha as peças. Tudo vai na mesma migration (o arquivo que muda o banco, em
`supabase/migrations/`), porque entre uma migration e outra a tabela ficaria aberta. Primeiro, uma tabela simples: quem
ou o que tem o horário (uma pessoa, uma sala, uma cadeira).

```sql
create table public.agendas (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid not null references public.empresas (id) on delete cascade,
  nome text not null check (length(trim(nome)) between 1 and 200),
  unique (empresa_id, id) -- o par que as outras tabelas usam para apontar para cá sem errar de empresa
);
create trigger empresa_nao_muda before update on public.agendas
  for each row execute function privado.empresa_nao_muda();

alter table public.agendas enable row level security;
revoke all on public.agendas from public, anon, authenticated;
grant select, insert, update, delete on public.agendas to authenticated, service_role;

create policy agendas_ler on public.agendas for select to authenticated
  using (empresa_id in (select privado.empresas_onde_sou('dono', 'gestor', 'atendente')));
create policy agendas_criar on public.agendas for insert to authenticated
  with check (empresa_id in (select privado.empresas_onde_sou('dono', 'gestor')));
create policy agendas_alterar on public.agendas for update to authenticated
  using (empresa_id in (select privado.empresas_onde_sou('dono', 'gestor')))
  with check (empresa_id in (select privado.empresas_onde_sou('dono', 'gestor')));
create policy agendas_apagar on public.agendas for delete to authenticated
  using (empresa_id in (select privado.empresas_onde_sou('dono', 'gestor')));
```

Agora uma que aponta para outras (a chave leva a empresa junto) e compara as próprias linhas, para ninguém marcar em cima
de um horário ocupado. A tela não consegue garantir isso, porque dois cliques podem chegar juntos.

```sql
create extension if not exists btree_gist with schema extensions; -- a trava do horário precisa dela

create table public.agendamentos (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid not null references public.empresas (id) on delete cascade,
  agenda_id uuid not null,
  contato_id uuid not null,
  comeca_em timestamptz not null,
  termina_em timestamptz not null,
  situacao text not null default 'marcado' check (situacao in ('marcado', 'feito', 'faltou', 'cancelado')),
  check (termina_em > comeca_em),
  unique (empresa_id, id),
  foreign key (empresa_id, agenda_id) references public.agendas (empresa_id, id),
  foreign key (empresa_id, contato_id) references public.contatos (empresa_id, id),
  -- Vai do começo até antes do fim: 9h às 10h não bate com 10h às 11h. Sem a empresa na conta, a recusa diria a uma
  -- empresa que a outra está ocupada. Vale para todo `unique` e `exclude`.
  constraint horario_ja_ocupado exclude using gist (
    empresa_id with =, agenda_id with =, tstzrange(comeca_em, termina_em) with &&
  ) where (situacao in ('marcado', 'feito'))
);
create index agendamentos_por_hora on public.agendamentos (empresa_id, comeca_em);
create index agendamentos_por_contato on public.agendamentos (empresa_id, contato_id);
create trigger empresa_nao_muda before update on public.agendamentos
  for each row execute function privado.empresa_nao_muda();

alter table public.agendamentos enable row level security;
revoke all on public.agendamentos from public, anon, authenticated;
grant select, insert, update, delete on public.agendamentos to authenticated, service_role;

create policy agendamentos_ler on public.agendamentos for select to authenticated
  using (empresa_id in (select privado.empresas_onde_sou('dono', 'gestor', 'atendente')));
create policy agendamentos_criar on public.agendamentos for insert to authenticated
  with check (empresa_id in (select privado.empresas_onde_sou('dono', 'gestor', 'atendente')));
create policy agendamentos_alterar on public.agendamentos for update to authenticated
  using (empresa_id in (select privado.empresas_onde_sou('dono', 'gestor', 'atendente')))
  with check (empresa_id in (select privado.empresas_onde_sou('dono', 'gestor', 'atendente')));
create policy agendamentos_apagar on public.agendamentos for delete to authenticated
  using (empresa_id in (select privado.empresas_onde_sou('dono', 'gestor')));
```

Horário ocupado volta com o código `23P01`: na tela, "esse horário acabou de ser ocupado", e a agenda recarrega.

Depois, duas edições na PARTE 1 de `testes/banco-de-teste.mjs`. A primeira, em `PODE`, diz quem pode o quê:

```js
  agendas: { ler: TODOS, criar: ['dono', 'gestor'], alterar: ['dono', 'gestor'], apagar: ['dono', 'gestor'] },
  agendamentos: { ler: TODOS, criar: TODOS, alterar: TODOS, apagar: ['dono', 'gestor'] },
```

A segunda, em `semear()`, põe uma linha em cada empresa. Tabela vazia passa em qualquer teste e não prova nada:

```js
    const agenda = (await banco.query(
      `insert into public.agendas (empresa_id, nome) values ($1, 'Sala 1') returning id`, [id])).rows[0].id
    await banco.query(
      `insert into public.agendamentos (empresa_id, agenda_id, contato_id, comeca_em, termina_em)
       values ($1, $2, $3, '2026-03-02 09:00-03', '2026-03-02 09:30-03')`, [id, agenda, contato])
```

Rode `npm test`. Enquanto faltar uma peça, ele diz qual. Se reprovar, conserte a migration, e não o teste.

**Mudou quem pode apagar?** Mude a política e a linha de `PODE` juntas. O teste confere nos dois sentidos: quem
está na lista consegue, e quem não está é recusado.

## Casos que fogem da receita

**Tabela igual para todas as empresas**, como a lista de planos. Não tem `empresa_id`, e a exceção se declara com o
motivo, para o conferidor e para quem ler depois. Em `banco-de-teste.mjs`, declare também em
`EXCECOES.tabelasSemEmpresa`.

```sql
-- conferir: ok tabela-sem-empresa (lista de planos, igual para todas as empresas)
create table public.planos (
  id uuid primary key default gen_random_uuid(),
  nome text not null,
  preco_centavos bigint not null check (preco_centavos >= 0)
);
alter table public.planos enable row level security;
revoke all on public.planos from public, anon, authenticated;
grant select on public.planos to authenticated;
grant select, insert, update, delete on public.planos to service_role;
-- conferir: ok politica-aberta (o preço é igual para todo mundo, e ninguém escreve por aqui)
create policy planos_ler on public.planos for select to authenticated using (true);
```

**View** (uma consulta salva com nome de tabela). Ela lê por cima da RLS, a não ser que você peça o contrário com
`security_invoker`:

```sql
create view public.negocios_por_situacao with (security_invoker = true) as
  select empresa_id, situacao, count(*) as quantidade, sum(valor_centavos)::bigint as total_centavos
    from public.negocios group by empresa_id, situacao;
revoke all on public.negocios_por_situacao from public, anon, authenticated;
grant select on public.negocios_por_situacao to authenticated;
```

**Arquivos.** O balde (a pasta principal do Storage, onde o Supabase guarda arquivos) é privado, e cada arquivo mora
numa pasta com o id da empresa: `<id da empresa>/contrato.pdf`. A política compara a pasta. Balde público entrega o
arquivo a quem tiver o endereço, sem perguntar nada
([Supabase](https://supabase.com/docs/guides/storage/security/access-control), conferido em 23/12/2026).

```sql
insert into storage.buckets (id, name, public) values ('anexos', 'anexos', false);
create policy anexos_ler on storage.objects for select to authenticated
  using (bucket_id = 'anexos' and (storage.foldername(name))[1] in
    (select privado.empresas_onde_sou('dono', 'gestor', 'atendente')::text));
create policy anexos_enviar on storage.objects for insert to authenticated
  with check (bucket_id = 'anexos' and (storage.foldername(name))[1] in
    (select privado.empresas_onde_sou('dono', 'gestor', 'atendente')::text));
create policy anexos_apagar on storage.objects for delete to authenticated
  using (bucket_id = 'anexos' and (storage.foldername(name))[1] in
    (select privado.empresas_onde_sou('dono', 'gestor')::text));
```

**Função.** O comum é rodar com o poder de quem chama, e aí a RLS vale dentro dela. `security definer` (rodar com o
poder de quem criou) passa por cima da RLS e alcança todas as empresas. Use só quando não há outro jeito, e com quatro
coisas:

- `set search_path = ''`, e `revoke` de `public` e `anon`;
- na primeira linha, a pergunta "que papel esta pessoa tem **nesta** empresa?". Conferir só se ela entrou na conta não
  protege nada: qualquer um cria uma conta e pede com o id da empresa dos outros. O modelo é a `equipe_da_empresa`, em
  `convidar-para-a-equipe.md`. A `criar_empresa` não serve de modelo, porque não recebe id;
- uma linha em `EXCECOES.funcoesComPoder`, dizendo como ela confere. O teste de isolamento reprova enquanto faltar. Vale
  também para função guardada em `privado`, como o
  [Supabase recomenda](https://supabase.com/docs/guides/database/postgres/row-level-security) (conferido em 23/12/2026): a
  API não mostra esse esquema, e mesmo assim um atalho em `public` chega nela. Ali o nome leva o esquema:
  `'privado.nome_dela'`;
- um teste em que o dono da A pede a B e é recusado. Se a linha de cima é verdade, só este teste sabe.

**Servidor com a chave secreta.** Ela passa por cima da RLS, então ali o banco não protege ninguém. Use só em
webhook e tarefa agendada, filtre toda consulta por `empresa_id`, e leia a empresa do banco, nunca do pedido.

**Pessoa que participa de duas empresas.** A RLS deixa ela ver as duas, e está certo. Quem escolhe a empresa da vez é
a tela, então toda lista filtra por ela. Sem o filtro, os contatos das duas aparecem misturados.

## Do lado do código

Mudar ou apagar uma linha que a pessoa não alcança **não dá erro**: o banco responde que deu certo e que mexeu em
zero linhas. Peça a linha de volta e confira:

```ts
const { data, error } = await supabase.from('negocios').update({ titulo }).eq('id', id).select('id')
if (error) throw error
if (data.length === 0) throw new Error('Este negócio não existe ou não é seu.')
```

Esconder o botão de quem não pode é gentileza com quem usa. A trava é a do banco, e ela vale mesmo se a tela errar.

## O que o teste prova, e o que não prova

Prova, para cada tabela que existe no banco, que gente de outra empresa e quem não fez login não lê, não cria, não
altera, não move e não apaga, nem com um comando sem `where`, que não passa pela política de ler. E que cada papel da
própria empresa faz o que está em `PODE` e nada além.

Não prova:

- o que uma função `security definer` faz por dentro. Ele cobra a explicação, e o teste dela é você quem escreve;
- o que foi mudado à mão no painel do Supabase. O teste monta um banco novo a partir das migrations, então mude o
  banco só por migration;
- o Storage, o login e as telas. Confira esses com duas contas de verdade, como está em `antes-de-publicar.md`;
- que o Supabase de amanhã funciona igual ao de hoje. O banco de teste imita os papéis dele, não o serviço inteiro.
