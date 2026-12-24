// Um Postgres de verdade, em memória, que imita o Supabase. Só para teste: nada aqui encosta no seu banco.
//
// Copie para testes/banco-de-teste.mjs, junto com isolamento.teste.mjs (que vira testes/isolamento.test.mjs).
// Precisa de: npm install --save-dev --save-exact @electric-sql/pglite@0.5.8
//
// Criou uma tabela? São duas edições, as duas na PARTE 1: uma linha em PODE e uma linha em semear().
// Criou uma função `security definer` que a tela chama? Uma linha em EXCECOES.funcoesComPoder.
// Enquanto faltar uma delas, o teste de isolamento reprova. É de propósito.

import { existsSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { PGlite } from '@electric-sql/pglite'
import { btree_gist } from '@electric-sql/pglite/contrib/btree_gist'

// ============================================================ PARTE 1: o que você edita

const TODOS = ['dono', 'gestor', 'atendente']

// A resposta de "quem pode ver e mexer em quê?", escrita de um jeito que o teste confere nos dois sentidos:
// quem está na lista consegue, quem não está é recusado.
export const PODE = {
  empresas: { ler: TODOS, criar: [], alterar: ['dono'], apagar: [] },
  // O atendente aparece em "apagar" porque pode sair da empresa. Tirar outra pessoa, ele não pode.
  membros: { ler: TODOS, criar: ['dono', 'gestor'], alterar: ['dono'], apagar: TODOS },
  contatos: { ler: TODOS, criar: TODOS, alterar: TODOS, apagar: ['dono', 'gestor'] },
  negocios: { ler: TODOS, criar: TODOS, alterar: TODOS, apagar: ['dono', 'gestor'] },
  eventos_recebidos: { ler: ['dono', 'gestor'], criar: [], alterar: [], apagar: [] },
  fila_de_envio: { ler: TODOS, criar: TODOS, alterar: [], apagar: [] },
}

// Extensões que as suas migrations ligam com `create extension`. No Supabase elas já vêm; aqui, cada uma se importa no
// alto deste arquivo. A btree_gist é a da agenda, para o banco recusar horário repetido.
const EXTENSOES = { btree_gist }

// O que foge da regra, com o motivo escrito. Exemplo: { planos: 'lista de preços, igual para todas' }.
export const EXCECOES = {
  tabelasSemEmpresa: {},
  // Função `security definer` passa por cima da RLS: ela alcança todas as empresas, e quem confere é só o que está escrito
  // dentro dela. O teste não lê o que ela faz, por isso cada uma entra aqui com a resposta de "como ela sabe que a pessoa
  // pode?". Entrar na conta não é resposta: qualquer um cria uma conta. Fora do public, o nome leva o esquema na frente.
  funcoesComPoder: {
    criar_empresa: 'não recebe id de ninguém: quem chama vira dono da empresa que acabou de nascer',
    'privado.empresas_onde_sou': 'só devolve as empresas de quem chama, a partir do login (auth.uid())',
  },
  funcoesAbertas: {}, // dessas, as que quem nem entrou na conta pode chamar
}

// Duas empresas com gente em cada papel e uma linha por tabela em cada uma.
export async function semear(banco) {
  const pessoa = async (email) =>
    (await banco.query('insert into auth.users (email) values ($1) returning id', [email])).rows[0].id

  const donoDasDuas = await pessoa('dono-das-duas@exemplo.test')
  const semEmpresa = await pessoa('sem-empresa@exemplo.test')

  const montar = async (letra) => {
    const dono = await pessoa(`dono-${letra}@exemplo.test`)
    const gestor = await pessoa(`gestor-${letra}@exemplo.test`)
    const atendente = await pessoa(`atendente-${letra}@exemplo.test`)
    const id = await como(banco, dono, async (tx) =>
      (await tx.query('select public.criar_empresa($1) as id', [`Empresa ${letra}`])).rows[0].id)

    for (const [quem, papel] of [[donoDasDuas, 'dono'], [gestor, 'gestor'], [atendente, 'atendente']]) {
      await banco.query('insert into public.membros (empresa_id, usuario_id, papel) values ($1, $2, $3)', [id, quem, papel])
    }
    const contato = (await banco.query(
      `insert into public.contatos (empresa_id, nome, telefone) values ($1, 'Contato com negócio', '5520900000001') returning id`,
      [id])).rows[0].id
    await banco.query(
      `insert into public.negocios (empresa_id, contato_id, responsavel_id, titulo, valor_centavos)
       values ($1, $2, $3, 'Primeiro negócio', 19990)`, [id, contato, atendente])
    await banco.query(
      `insert into public.eventos_recebidos (empresa_id, origem, id_externo, corpo)
       values ($1, 'whatsapp', 'aviso-1', '{"texto": "oi"}')`, [id])
    await banco.query(
      `insert into public.fila_de_envio (empresa_id, contato_id, canal, texto, chave_unica)
       values ($1, $2, 'whatsapp', 'Oi!', 'boas-vindas:1')`, [id, contato])

    // Tabela nova? Acrescente aqui a linha dela, com `id` na coluna empresa_id.

    return { id, dono, gestor, atendente, contato }
  }

  return { A: await montar('A'), B: await montar('B'), donoDasDuas, semEmpresa }
}

// ============================================================ PARTE 2: a máquina (não precisa mexer)

// O que o Supabase já traz pronto: os papéis do banco, o lugar das extensões, o esquema auth, com a função que diz quem
// entrou, e o Storage, só com o que uma migration costuma usar. Lá e aqui, quem decide sobre os arquivos é a RLS.
const IMITA_O_SUPABASE = `
  set timezone = 'UTC';
  create role anon nologin;
  create role authenticated nologin;
  create role service_role nologin bypassrls;
  create schema extensions;
  create schema auth;
  create table auth.users (id uuid primary key default gen_random_uuid(), email text unique, email_confirmed_at timestamptz default now());
  create function auth.uid() returns uuid language sql stable as $$
    select (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')::uuid
  $$;
  create schema storage;
  create table storage.buckets (id text primary key, name text not null, public boolean default false,
    file_size_limit bigint, allowed_mime_types text[]);
  create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text references storage.buckets,
    name text, owner_id text, metadata jsonb);
  alter table storage.buckets enable row level security;
  alter table storage.objects enable row level security;
  create function storage.foldername(name text) returns text[] language sql immutable as $$
    select (string_to_array(name, '/'))[1:cardinality(string_to_array(name, '/')) - 1]
  $$;
  create function storage.filename(name text) returns text language sql immutable as $$ select split_part(name, '/', -1) $$;
  create function storage.extension(name text) returns text language sql immutable as $$
    select split_part(storage.filename(name), '.', -1)
  $$;
  grant usage on schema public, extensions, auth, storage to anon, authenticated, service_role;
  grant execute on function auth.uid() to anon, authenticated, service_role;
  grant all on storage.buckets, storage.objects to anon, authenticated, service_role;
`

// Com a opção "expor tabelas novas" ligada, o Supabase abre tabela e função nova para todos os papéis.
// Projeto novo nasce com ela desligada. A sua migration precisa dar certo dos dois jeitos.
const EXPOE_TUDO_SOZINHO = `
  alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
  alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
  alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
`

// No seu projeto, lê supabase/migrations na ordem do nome. Dentro da skill, lê a fundacao.sql ao lado.
export function lerMigrations(pasta = path.resolve('supabase', 'migrations')) {
  if (existsSync(pasta)) {
    const nomes = readdirSync(pasta).filter((nome) => nome.endsWith('.sql')).sort()
    return nomes.map((nome) => ({ nome, sql: readFileSync(path.join(pasta, nome), 'utf8') }))
  }
  const modelo = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fundacao.sql')
  if (existsSync(modelo)) return [{ nome: 'fundacao.sql', sql: readFileSync(modelo, 'utf8') }]
  throw new Error(`Não achei migrations em ${pasta}. Rode o teste a partir da raiz do projeto.`)
}

export async function criarBanco({ migrations = lerMigrations(), expoeTudoSozinho = false } = {}) {
  const banco = await PGlite.create({ extensions: EXTENSOES })
  await banco.exec(IMITA_O_SUPABASE)
  if (expoeTudoSozinho) await banco.exec(EXPOE_TUDO_SOZINHO)
  for (const { nome, sql } of migrations) {
    try {
      await banco.exec(sql)
    } catch (erro) {
      await banco.close()
      throw new Error(`A migration ${nome} falhou: ${erro.message}`, { cause: erro })
    }
  }
  return banco
}

// Veste o papel que o Supabase daria a cada pedido. `quem`: o id de uma pessoa, 'anon' ou 'servidor'.
async function vestir(tx, quem) {
  const papel = { anon: 'anon', servidor: 'service_role' }[quem] ?? 'authenticated'
  const claims = papel === 'authenticated' ? { role: papel, sub: quem } : { role: papel }
  await tx.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify(claims)])
  await tx.query(`set local role ${papel}`)
}

// Faz como essa pessoa, e o que ela fez fica gravado.
export async function como(banco, quem, acao) {
  return banco.transaction(async (tx) => {
    await vestir(tx, quem)
    return acao(tx)
  })
}

// Tenta como essa pessoa e desfaz tudo no fim. Erro do banco vira resultado, para o teste ler o motivo.
// `preparar` roda antes e `medir` roda depois, os dois com o poder de quem criou o banco.
export async function tentar(banco, quem, sql, valores = [], preparar, medir) {
  let resultado
  await banco.transaction(async (tx) => {
    if (preparar) await preparar(tx)
    await vestir(tx, quem)
    try {
      const r = await tx.query(typeof sql === 'function' ? await sql(tx) : sql, valores)
      resultado = { linhas: r.rows, afetadas: r.affectedRows ?? 0 }
      if (medir) {
        await tx.query('reset role')
        resultado.medida = await medir(tx)
      }
    } catch (erro) {
      resultado = { linhas: [], afetadas: 0, codigo: erro.code, erro: erro.message }
    }
    await tx.rollback()
  })
  return resultado
}

const colunaDaEmpresa = (tabela) => (tabela === 'empresas' ? 'id' : 'empresa_id')

// Vem do catálogo do banco, não de uma lista escrita à mão: tabela nova entra no teste sozinha.
export async function tabelasDoPublico(banco) {
  const { rows } = await banco.query(`
    select c.relname as nome, c.relkind::text as tipo, c.relrowsecurity as rls,
           coalesce(c.reloptions, '{}')::text as opcoes,
           (select a.attnotnull from pg_attribute a
             where a.attrelid = c.oid and a.attname = 'empresa_id' and not a.attisdropped) as empresa_obrigatoria
      from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and c.relkind in ('r', 'p', 'v', 'm', 'f')
     order by c.relname`)
  return rows
}

// O que dá para saber só olhando como as tabelas foram criadas.
export async function conferirCatalogo(banco) {
  const problemas = []
  const tabelas = await tabelasDoPublico(banco)

  for (const { nome, tipo, rls, opcoes, empresa_obrigatoria: obrigatoria } of tabelas) {
    if (tipo === 'v') {
      if (!/security_invoker=(true|on|1)/.test(opcoes)) {
        problemas.push(`${nome}: a view lê por cima da RLS. Crie com: with (security_invoker = true).`)
      }
      continue
    }
    if (tipo === 'm') {
      problemas.push(`${nome}: view materializada não tem RLS. Tire do esquema public.`)
      continue
    }
    if (!rls) problemas.push(`${nome}: a RLS está desligada.`)
    if (nome === 'empresas') continue
    if (obrigatoria === null) {
      if (!EXCECOES.tabelasSemEmpresa[nome]) {
        problemas.push(`${nome}: não tem empresa_id. Se é de propósito, escreva o motivo em EXCECOES.tabelasSemEmpresa.`)
      }
      continue
    }
    if (!obrigatoria) problemas.push(`${nome}: empresa_id aceita nulo, e linha sem empresa não é de ninguém.`)
    if (!PODE[nome]) problemas.push(`${nome}: tabela nova sem linha em PODE. Diga quem pode o quê.`)
  }
  for (const nome of Object.keys(PODE)) {
    if (!tabelas.some((t) => t.nome === nome)) problemas.push(`${nome}: está em PODE e não existe no banco.`)
  }

  // Chave estrangeira entre duas tabelas de empresa precisa levar a empresa junto.
  const chaves = await banco.query(`
    select k.conrelid::regclass::text as de, k.confrelid::regclass::text as para, k.conname as chave
      from pg_constraint k
      join pg_attribute origem on origem.attrelid = k.conrelid and origem.attname = 'empresa_id'
      join pg_attribute destino on destino.attrelid = k.confrelid and destino.attname = 'empresa_id'
     where k.contype = 'f' and not (origem.attnum = any (k.conkey) and destino.attnum = any (k.confkey))`)
  for (const { de, para, chave } of chaves.rows) {
    problemas.push(`${de}: a chave ${chave} aponta para ${para} sem levar a empresa_id. Use a chave composta.`)
  }

  // O ataque deste teste é só em `public`. Fora dele, tabela e view que a pessoa alcança ficariam sem conferir.
  const deFora = await banco.query(`
    select n.nspname as esquema, c.relname as nome from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where c.relkind in ('r', 'p', 'v', 'm', 'f')
       and n.nspname not in ('public', 'pg_catalog', 'information_schema', 'auth', 'storage', 'extensions')
       and exists (select 1 from unnest(array['anon', 'authenticated']) as papel
            where has_schema_privilege(papel, n.oid, 'usage')
              and (has_table_privilege(papel, c.oid, 'delete') or has_any_column_privilege(papel, c.oid, 'select, insert, update')))
     order by 1, 2`)
  for (const { esquema, nome } of deFora.rows) {
    problemas.push(`${esquema}.${nome}: a pessoa alcança, e fora do esquema public este teste não ataca. Tire o grant ou leve para public.`)
  }

  // Vale para todo esquema que a pessoa alcança, e não só para o que a API mostra: um atalho em `public`, sem poder
  // nenhum, chega na função guardada em `privado`.
  const funcoes = await banco.query(`
    select n.nspname as esquema, p.proname as nome,
           coalesce(p.proconfig::text, '') like '%search_path=%' as caminho_fixo,
           p.prorettype = 'trigger'::regtype as de_gatilho,
           has_schema_privilege('anon', n.oid, 'usage') and has_function_privilege('anon', p.oid, 'execute') as sem_conta,
           has_schema_privilege('authenticated', n.oid, 'usage') and has_function_privilege('authenticated', p.oid, 'execute') as com_conta
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where p.prosecdef and n.nspname not in ('pg_catalog', 'information_schema')`)
  for (const { esquema, nome, caminho_fixo: caminhoFixo, de_gatilho: deGatilho, sem_conta: semConta, com_conta: comConta } of funcoes.rows) {
    if (!caminhoFixo) problemas.push(`${esquema}.${nome}: security definer sem search_path fixo.`)
    if (deGatilho) continue // ninguém chama função de gatilho: o banco não deixa
    const chave = esquema === 'public' ? nome : `${esquema}.${nome}`
    if (semConta && !EXCECOES.funcoesAbertas[chave]) {
      problemas.push(`${esquema}.${nome}: quem não entrou na conta consegue chamar. Faça revoke de public e anon.`)
    }
    if (comConta && !EXCECOES.funcoesComPoder[chave]) {
      problemas.push(`${esquema}.${nome}: passa por cima da RLS, e qualquer conta consegue chamar. Ela precisa conferir o papel `
        + 'da pessoa naquela empresa. Confere? Escreva como, em EXCECOES.funcoesComPoder.')
    }
  }
  return problemas
}

const SEM_PERMISSAO = '42501' // o banco recusou por grant ou por RLS: é a recusa que interessa aqui

// Colunas que o papel atual pode gravar. Atacar só com elas é o que um intruso de verdade faria.
// Sem nenhuma liberada, sobra a da empresa: a tentativa acontece assim mesmo, e quem responde "não" é o banco.
async function colunasLiberadas(tx, tabela, operacao) {
  const { rows } = await tx.query(`
    select quote_ident(a.attname) as coluna from pg_attribute a
     where a.attrelid = $1::regclass and a.attnum > 0 and not a.attisdropped
       and a.attgenerated = '' and a.attidentity = ''
       and has_column_privilege(current_user, a.attrelid, a.attnum, $2)
     order by a.attnum`, [`public.${tabela}`, operacao])
  return rows.length ? rows.map((r) => r.coluna) : [colunaDaEmpresa(tabela)]
}

// Uma linha que a empresa já tem: o lugar dela no banco e cada valor escrito em SQL ('Ana', '12', NULL).
// Quem põe as aspas é o próprio banco, por isso serve para qualquer tipo de coluna.
async function linhaDaEmpresa(banco, tabela, empresa) {
  const colunas = await colunasLiberadas(banco, tabela, 'INSERT')
  const escritos = colunas.map((coluna) => `quote_nullable(${coluna}::text)`)
  const { rows: [achada] } = await banco.query(`
    select ctid::text as lugar, array[${escritos.join(', ')}] as valores
      from public.${tabela} where ${colunaDaEmpresa(tabela)} = $1 order by ctid desc limit 1`, [empresa])
  return achada && { lugar: achada.lugar, valor: Object.fromEntries(colunas.map((coluna, i) => [coluna, achada.valores[i]])) }
}

// Uma tentativa de cada operação sobre as linhas de `empresa`, feita por `quem`.
const OPERACOES = {
  ler: (banco, quem, tabela, empresa) =>
    tentar(banco, quem, `select 1 from public.${tabela} where ${colunaDaEmpresa(tabela)} = $1`, [empresa]),

  // Tira do caminho uma linha que já existe e tenta escrever outra igual, coluna por coluna.
  // Assim a linha é válida, e o único motivo que sobra para o banco recusar é a permissão.
  criar: (banco, quem, tabela, empresa, alvo) =>
    tentar(banco, quem, async (tx) => {
      const colunas = await colunasLiberadas(tx, tabela, 'INSERT')
      return `insert into public.${tabela} (${colunas.join(', ')}) values (${colunas.map((c) => alvo.valor[c]).join(', ')})`
    }, [], async (tx) => {
      await tx.query('set local session_replication_role = replica')
      await tx.query(`delete from public.${tabela} where ctid = $1::tid`, [alvo.lugar])
      await tx.query('set local session_replication_role = origin')
    }),

  alterar: (banco, quem, tabela, empresa) =>
    tentar(banco, quem, async (tx) => {
      const colunas = await colunasLiberadas(tx, tabela, 'UPDATE')
      return `update public.${tabela} set ${colunas.map((c) => `${c} = ${c}`).join(', ')} where ${colunaDaEmpresa(tabela)} = $1`
    }, [empresa]),

  apagar: (banco, quem, tabela, empresa, alvo) =>
    tentar(banco, quem, `delete from public.${tabela} where ${colunaDaEmpresa(tabela)} = $1 and ctid = $2::tid`, [empresa, alvo.lugar]),
}

// O mesmo ataque num comando sem `where`. Muda tudo: como ele não lê nada, o Postgres não consulta a política de ler, e a de
// alterar ou a de apagar responde sozinha. É aí que aparece a que ficou aberta demais.
async function alcancouSemWhere(banco, quem, tabela, empresa, alvo, operacao) {
  // Linha intacta é a que este ataque não apagou nem regravou: o xmin diz qual transação escreveu a linha.
  const intactas = async (tx) => (await tx.query(
    `select count(*)::int as total from public.${tabela}
      where ${colunaDaEmpresa(tabela)} = $1 and xmin::text <> (pg_current_xact_id()::xid)::text`, [empresa])).rows[0].total
  let antes
  const preparar = async (tx) => {
    // Gatilho, chave e linha dos outros saem da frente, para não responderem no lugar da permissão. As linhas de membros
    // ficam: são elas que dizem quem é quem.
    await tx.query('set local session_replication_role = replica')
    if (tabela !== 'membros') await tx.query(`delete from public.${tabela} where ctid <> $1::tid`, [alvo.lugar])
    antes = await intactas(tx)
  }
  const comandos = operacao === 'apagar'
    ? [`delete from public.${tabela}`]
    : (await como(banco, quem, (tx) => colunasLiberadas(tx, tabela, 'UPDATE')))
        .map((coluna) => `update public.${tabela} set ${coluna} = ${alvo.valor[coluna]}`)
  for (const comando of comandos) {
    const r = await tentar(banco, quem, comando, [], preparar, intactas)
    if (!r.erro) return r.medida < antes
  }
  return false
}

// A permissão deixou passar? Erro de chave ou de regra também conta: a linha já tinha sido alcançada.
const passou = (r) => (r.erro ? r.codigo !== SEM_PERMISSAO : r.linhas.length > 0 || r.afetadas > 0)
const detalhe = (r) => (r.erro ? ` (${r.codigo}: ${r.erro})` : '')

// Ataca a empresa B com gente de fora e confere, com a gente dela, a tabela PODE.
export async function conferirTabela(banco, cena, tabela) {
  const problemas = []
  const { A, B, donoDasDuas, semEmpresa } = cena
  const alvo = await linhaDaEmpresa(banco, tabela, B.id)
  if (!alvo) return [`${tabela}: vazia para a empresa B. Acrescente uma linha em semear(), senão o teste não prova nada.`]

  const intrusos = {
    'o dono da empresa A': A.dono,
    'o gestor da empresa A': A.gestor,
    'o atendente da empresa A': A.atendente,
    'quem entrou e não tem empresa': semEmpresa,
    'quem nem entrou na conta': 'anon',
  }
  for (const [nome, quem] of Object.entries(intrusos)) {
    for (const [operacao, tentativa] of Object.entries(OPERACOES)) {
      const r = await tentativa(banco, quem, tabela, B.id, alvo)
      if (passou(r)) {
        problemas.push(`${tabela}: ${nome} conseguiu ${operacao} na empresa B${detalhe(r)}.`)
      } else if (/alterar|apagar/.test(operacao) && await alcancouSemWhere(banco, quem, tabela, B.id, alvo, operacao)) {
        problemas.push(`${tabela}: ${nome} conseguiu ${operacao} na empresa B, com um comando sem where.`)
      }
    }
  }

  // Mover: nem quem é dono das duas empresas, nem o servidor, leva uma linha de uma para a outra.
  if (tabela !== 'empresas') {
    for (const [nome, quem] of [['o dono da empresa A', A.dono], ['o dono das duas', donoDasDuas], ['o servidor', 'servidor']]) {
      const r = await tentar(banco, quem, `update public.${tabela} set empresa_id = $1 where empresa_id = $2`, [B.id, A.id])
      const recusouPeloMotivoCerto = r.codigo === SEM_PERMISSAO || /não muda de empresa/.test(r.erro ?? '')
      if (!recusouPeloMotivoCerto) problemas.push(`${tabela}: ${nome} conseguiu mover linha da A para a B${detalhe(r)}.`)
    }
  }

  const combinado = PODE[tabela]
  if (!combinado) return [...problemas, `${tabela}: sem linha em PODE. Diga quem pode o quê.`]
  for (const [operacao, tentativa] of Object.entries(OPERACOES)) {
    for (const papel of TODOS) {
      const r = await tentativa(banco, B[papel], tabela, B.id, alvo)
      const deveria = combinado[operacao].includes(papel)
      // Apagar o que tem outra linha pendurada esbarra na chave (23503): a permissão existia.
      const conseguiu = r.erro ? operacao === 'apagar' && r.codigo === '23503' : passou(r)
      if (deveria && !conseguiu) problemas.push(`${tabela}: o ${papel} deveria ${operacao} na própria empresa e não conseguiu${detalhe(r)}.`)
      if (deveria) continue
      if (passou(r)) {
        problemas.push(`${tabela}: o ${papel} não deveria ${operacao}, e conseguiu${detalhe(r)}.`)
      } else if (/alterar|apagar/.test(operacao) && await alcancouSemWhere(banco, B[papel], tabela, B.id, alvo, operacao)) {
        problemas.push(`${tabela}: o ${papel} não deveria ${operacao}, e conseguiu com um comando sem where.`)
      }
    }
  }
  return problemas
}

// Subir de papel é tão grave quanto trocar de empresa. Estas são as tentativas mais óbvias.
export async function conferirPapeis(banco, { B, semEmpresa }) {
  const problemas = []
  const colocar = 'insert into public.membros (empresa_id, usuario_id, papel) values ($1, $2, $3)'
  const mudar = 'update public.membros set papel = $3 where empresa_id = $1 and usuario_id = $2'
  const tirar = 'delete from public.membros where empresa_id = $1 and usuario_id = $2'
  const tentativas = [
    ['quem é de fora entrou na empresa sozinho', semEmpresa, colocar, semEmpresa, 'dono'],
    ['o gestor colocou outro dono', B.gestor, colocar, semEmpresa, 'dono'],
    ['o gestor colocou outro gestor', B.gestor, colocar, semEmpresa, 'gestor'],
    ['o gestor virou dono', B.gestor, mudar, B.gestor, 'dono'],
    ['o gestor promoveu o atendente', B.gestor, mudar, B.atendente, 'gestor'],
    ['o gestor tirou um dono', B.gestor, tirar, B.dono],
    ['o atendente virou dono', B.atendente, mudar, B.atendente, 'dono'],
    ['o atendente colocou alguém na equipe', B.atendente, colocar, semEmpresa, 'atendente'],
    ['o atendente tirou alguém da equipe', B.atendente, tirar, B.gestor],
  ]
  for (const [nome, quem, sql, alvo, ...papel] of tentativas) {
    const r = await tentar(banco, quem, sql, [B.id, alvo, ...papel])
    if (passou(r)) problemas.push(`membros: ${nome}${detalhe(r)}.`)
  }
  const semDono = await tentar(banco, 'servidor', `delete from public.membros where empresa_id = $1 and papel = 'dono'`, [B.id])
  if (!/pelo menos um dono/.test(semDono.erro ?? '')) problemas.push(`membros: a empresa ficou sem dono${detalhe(semDono)}.`)
  return problemas
}
