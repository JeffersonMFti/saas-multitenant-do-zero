# Convidar para a equipe

Leia quando a empresa precisar pôr mais gente para dentro. Costuma ser a segunda fatia, logo depois da primeira tarefa.

O convite é uma porta para os dados da empresa. Por isso ele vem pronto, com o ataque junto. Feito de memória, o defeito
comum é a pessoa conseguir mudar o papel do próprio convite e entrar como dona.

## Como funciona

1. O dono ou o gestor digita o e-mail e escolhe o papel. O banco sorteia um código, guarda só o resumo dele (hash, uma conta
   que não dá para desfazer) e devolve o código **uma vez**.
2. A tela monta o link com o código. Na primeira versão, basta um botão de copiar, e a pessoa manda por onde quiser.
3. Quem recebe abre o link, entra com **aquele** e-mail (ou cria a conta) e aperta "Aceitar".
4. O banco confere o código, a validade, o e-mail da conta e se quem convidou ainda pode dar aquele papel. Só então põe a
   pessoa na equipe.

## O banco

Tudo numa migration nova. A última parte fecha a porta antiga: daqui em diante ninguém entra numa equipe sem aceitar.

```sql
create table public.convites (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid not null references public.empresas (id) on delete cascade,
  email text not null check (email = lower(trim(email)) and email like '_%@_%._%'),
  papel text not null check (papel in ('dono', 'gestor', 'atendente')),
  codigo_sha256 text not null unique,
  convidado_por uuid not null default auth.uid() references auth.users (id) on delete cascade,
  vence_em timestamptz not null default now() + interval '7 days',
  aceito_em timestamptz,
  criado_em timestamptz not null default now()
);
create index convites_por_empresa on public.convites (empresa_id, criado_em);
create trigger empresa_nao_muda before update on public.convites
  for each row execute function privado.empresa_nao_muda();

alter table public.convites enable row level security;
revoke all on public.convites from public, anon, authenticated;
-- Sem `update`: convite errado se apaga e se faz outro. Quem convidou, a validade e o aceite, quem escreve é o banco.
grant select, delete on public.convites to authenticated;
grant insert (empresa_id, email, papel, codigo_sha256) on public.convites to authenticated;
grant select, insert, update, delete on public.convites to service_role;

create policy convites_ler on public.convites for select to authenticated
  using (empresa_id in (select privado.empresas_onde_sou('dono', 'gestor')));
-- O gestor só convida atendente. Senão ele convidaria a si mesmo, com outro e-mail, como dono.
create policy convites_criar on public.convites for insert to authenticated
  with check (
    empresa_id in (select privado.empresas_onde_sou('dono'))
    or (papel = 'atendente' and empresa_id in (select privado.empresas_onde_sou('gestor')))
  );
create policy convites_apagar on public.convites for delete to authenticated
  using (
    empresa_id in (select privado.empresas_onde_sou('dono'))
    or (papel = 'atendente' and empresa_id in (select privado.empresas_onde_sou('gestor')))
  );

-- Roda com o poder de quem chama, então são as políticas ali de cima que dizem quem pode.
create function public.convidar(p_empresa uuid, p_email text, p_papel text) returns text
language plpgsql set search_path = '' as $$
declare
  codigo text := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
begin
  insert into public.convites (empresa_id, email, papel, codigo_sha256)
  values (p_empresa, lower(trim(p_email)), p_papel, encode(sha256(convert_to(codigo, 'UTF8')), 'hex'));
  return codigo;
end $$;

-- Esta precisa passar por cima da RLS: quem aceita ainda não é da empresa. Em troca, ela confere tudo antes.
create function public.aceitar_convite(p_codigo text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  quem uuid := auth.uid();
  email_da_conta text;
  convite public.convites;
begin
  select lower(u.email) into email_da_conta from auth.users u
   where u.id = quem and u.email_confirmed_at is not null;
  if email_da_conta is null then
    raise exception 'Entre na sua conta e confirme o e-mail antes de aceitar.' using errcode = '42501';
  end if;

  -- `for update` segura o convite: dois cliques juntos não aceitam duas vezes.
  select * into convite from public.convites c
   where c.codigo_sha256 = encode(sha256(convert_to(p_codigo, 'UTF8')), 'hex')
     for update;
  -- A última pergunta é sobre quem convidou: sem ela, o sócio que saiu voltaria pelo convite que deixou pronto.
  if convite.id is null or convite.aceito_em is not null or convite.vence_em <= now()
     or convite.email <> email_da_conta or not exists (
       select 1 from public.membros m
        where m.empresa_id = convite.empresa_id and m.usuario_id = convite.convidado_por
          and (m.papel = 'dono' or (m.papel = 'gestor' and convite.papel = 'atendente'))
     ) then
    raise exception 'Este convite não vale para esta conta. Entre com o e-mail que foi convidado ou peça outro convite.'
      using errcode = '42501';
  end if;

  -- Quem já é da equipe fica com o papel que tem.
  insert into public.membros (empresa_id, usuario_id, papel) values (convite.empresa_id, quem, convite.papel)
  on conflict do nothing;
  -- Fecha também os outros convites da mesma pessoa: um esquecido viraria chave reserva para quem saiu da equipe.
  update public.convites c set aceito_em = now()
   where c.empresa_id = convite.empresa_id and c.email = convite.email and c.aceito_em is null;
  return convite.empresa_id;
end $$;

-- O e-mail mora em auth.users, que a API não mostra. Repare na ordem: primeiro a pergunta "esta pessoa administra ESTA
-- empresa?", e só depois a resposta. É o modelo para toda função `security definer` que recebe um id.
create function public.equipe_da_empresa(p_empresa uuid)
returns table (usuario_id uuid, email text, papel text, desde timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not exists (select 1 from privado.empresas_onde_sou('dono', 'gestor') as minha where minha = p_empresa) then
    raise exception 'Só quem administra a empresa vê esta lista.' using errcode = '42501';
  end if;
  return query
    select m.usuario_id, u.email::text, m.papel, m.criado_em
      from public.membros m join auth.users u on u.id = m.usuario_id
     where m.empresa_id = p_empresa
     order by m.criado_em, m.usuario_id;
end $$;

revoke all on function public.convidar(uuid, text, text), public.aceitar_convite(text), public.equipe_da_empresa(uuid)
  from public, anon;
grant execute on function public.convidar(uuid, text, text), public.aceitar_convite(text), public.equipe_da_empresa(uuid)
  to authenticated;

-- A porta antiga: o dono punha qualquer conta na equipe, sem perguntar a ela.
drop policy membros_criar on public.membros;
revoke insert on public.membros from authenticated;
```

## O teste

São três edições na PARTE 1 de `testes/banco-de-teste.mjs`. Em `PODE`, a linha de `membros` muda, e a de `convites` é nova:

```js
  membros: { ler: TODOS, criar: [], alterar: ['dono'], apagar: TODOS },
  convites: { ler: ['dono', 'gestor'], criar: ['dono', 'gestor'], alterar: [], apagar: ['dono', 'gestor'] },
```

Em `EXCECOES.funcoesComPoder`, a resposta de "como ela sabe que a pessoa pode?":

```js
    aceitar_convite: 'confere o código, a validade, o uso anterior, quem convidou e se o e-mail confirmado é o do convite',
    equipe_da_empresa: 'só responde a quem é dono ou gestor da empresa pedida',
```

Em `semear()`, um convite em cada empresa:

```js
    await banco.query(
      `insert into public.convites (empresa_id, email, papel, codigo_sha256, convidado_por)
       values ($1, 'convidada@exemplo.test', 'atendente', $2, $3)`, [id, `resumo ${letra}`, dono])
```

O teste de isolamento não lê o que uma função com esse poder faz por dentro. Quem prova é um teste dela, em
`testes/convite.test.mjs`. Toda função `security definer` que você criar ganha um assim:

```js
import test from 'node:test'
import assert from 'node:assert/strict'
import { como, criarBanco, semear, tentar } from './banco-de-teste.mjs'

test('convite: só entra quem foi chamado, uma vez, e cada empresa só vê a própria equipe', async (t) => {
  const banco = await criarBanco()
  t.after(() => banco.close())
  const { A, B, semEmpresa } = await semear(banco)
  const recusou = async (quem, sql, valores) => assert.equal((await tentar(banco, quem, sql, valores)).codigo, '42501')
  const aceitar = 'select public.aceitar_convite($1)'
  const convidar = 'select public.convidar($1, $2, $3) as codigo'
  const novoConvite = () => como(banco, B.gestor, async (tx) =>
    (await tx.query(convidar, [B.id, 'sem-empresa@exemplo.test', 'atendente'])).rows[0].codigo)

  const [codigo, reserva] = [await novoConvite(), await novoConvite()]
  await recusou(B.gestor, convidar, [B.id, 'outro@exemplo.test', 'dono'])
  await recusou(A.dono, aceitar, [codigo]) // o código vazou, e outra conta tentou

  // Cada estrago, sozinho, tem de bastar para o convite não valer. Depois ele se desfaz.
  for (const [estrago, conserto] of [
    ['update auth.users set email_confirmed_at = null', 'update auth.users set email_confirmed_at = now()'],
    ['update public.convites set vence_em = now()', `update public.convites set vence_em = now() + interval '1 day'`],
    [`update public.membros set papel = 'atendente' where papel = 'gestor'`,
      `update public.membros set papel = 'gestor' where usuario_id = '${B.gestor}'`],
  ]) {
    await banco.query(estrago)
    await recusou(semEmpresa, aceitar, [codigo])
    await banco.query(conserto)
  }
  await como(banco, semEmpresa, (tx) => tx.query(aceitar, [codigo]))
  for (const usado of [codigo, reserva]) await recusou(semEmpresa, aceitar, [usado])

  await recusou(A.dono, 'select * from public.equipe_da_empresa($1)', [B.id])
  const equipe = await tentar(banco, B.dono, 'select * from public.equipe_da_empresa($1)', [B.id])
  assert.ok(equipe.linhas.some((p) => p.email === 'sem-empresa@exemplo.test' && p.papel === 'atendente'))
})
```

## As telas

```ts
// Na tela da equipe. O código não aparece de novo: mostre o link na hora, com o botão de copiar.
const { data: codigo, error } = await supabase.rpc('convidar', { p_empresa: empresaId, p_email: email, p_papel: papel })
if (error) throw error
const link = `${enderecoDoSite}/convite?codigo=${codigo}`
```

- **Abrir o link não aceita nada.** Antivírus e prévia de mensagem abrem links sozinhos. Só o botão chama `aceitar_convite`.
- **Depois do login, a pessoa volta ao convite.** Se o endereço de volta vier no link, só aceite caminho do seu site: começa
  com `/`, e o segundo sinal não é `/` nem `\`. Senão, um link com o seu nome leva a pessoa para o site de um golpista.
- **Deixe ligada a opção "Confirm email"**, em Authentication, Sign In / Providers, no painel. Com ela desligada, qualquer
  e-mail digitado conta como confirmado ([Supabase](https://supabase.com/docs/guides/security/production-checklist), conferido
  em 23/12/2026).
- **Mostre os convites abertos** na mesma tela, com o botão de apagar. Quando alguém sai da equipe ou perde o papel, os que essa
  pessoa deixou abertos param de valer.
- **Mandar o e-mail sozinho** fica para depois: pede um serviço de envio, como está em `antes-de-publicar.md`.
