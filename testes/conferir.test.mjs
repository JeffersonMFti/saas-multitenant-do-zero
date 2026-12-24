// AC-04 e RN-05: o conferidor acusa cada defeito plantado, no lugar certo, e não acusa o que está certo.
// Ele roda aqui como a pessoa roda: pela linha de comando.
import test, { after, describe } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const RAIZ = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const SKILL = path.join(RAIZ, 'saas-multitenant-do-zero')
const CONFERIR = path.join(SKILL, 'scripts', 'conferir.mjs')
const DEFEITOS = path.join(RAIZ, 'testes', 'defeitos')

const rodar = (args, { cwd = RAIZ, antes = [] } = {}) => {
  const r = spawnSync(process.execPath, [...antes, CONFERIR, ...args], { cwd, encoding: 'utf8' })
  return { saida: r.status, texto: r.stdout, erro: r.stderr }
}
const conferir = (pasta) => {
  const r = rodar([pasta, '--json'])
  assert.notEqual(r.saida, 2, r.erro)
  return { ...JSON.parse(r.texto), saida: r.saida }
}
const resumo = (achados) => achados.map((a) => `${a.nivel} ${a.regra} ${a.arquivo}:${a.linha}`).sort()

// Pasta com espaço e acento de propósito: é assim que ela se chama no computador de muita gente.
const temporarias = []
after(() => temporarias.forEach((p) => rmSync(p, { recursive: true, force: true })))
const projeto = (arquivos) => {
  const fora = mkdtempSync(path.join(tmpdir(), 'conferir-'))
  temporarias.push(fora)
  const pasta = path.join(fora, 'Área de Trabalho', 'meu crm')
  mkdirSync(pasta, { recursive: true })
  for (const [nome, conteudo] of Object.entries(arquivos)) {
    mkdirSync(path.dirname(path.join(pasta, nome)), { recursive: true })
    writeFileSync(path.join(pasta, nome), conteudo)
  }
  return pasta
}
const arquivosDe = (pasta) => readdirSync(pasta, { recursive: true, withFileTypes: true })
  .filter((d) => d.isFile()).map((d) => path.join(d.parentPath, d.name))

// Uma migration certa, para os testes que mexem numa coisa de cada vez.
const CERTA = `
create table public.empresas (id uuid primary key, nome text not null);
alter table public.empresas enable row level security;
create policy empresas_ler on public.empresas for select to authenticated using (id in (select privado.empresas_onde_sou('dono')));
grant select on public.empresas to authenticated;
`
const TESTE = { 'testes/isolamento.test.mjs': '// a prova' }
const MIGRATION = 'supabase/migrations/20260101000000_inicio.sql'
const comSql = (sql, extra = {}) => conferir(projeto({ [MIGRATION]: CERTA + sql, ...TESTE, ...extra }))
// Linha onde um trecho aparece, contando a partir de 1.
const linhaDe = (texto, trecho) => texto.slice(0, texto.indexOf(trecho)).split('\n').length

describe('acusa cada defeito plantado', () => {
  // As marcas no fim das linhas do projeto de mentira dizem o que esperar.
  const esperados = arquivosDe(DEFEITOS).flatMap((arquivo) =>
    readFileSync(arquivo, 'utf8').split('\n').flatMap((linha, i) =>
      [...linha.matchAll(/(defeito|aviso): ([\w-]+(?:, [\w-]+)*)/g)].flatMap(([, tipo, regras]) =>
        regras.split(', ').map((regra) =>
          `${tipo === 'aviso' ? 'AVISO' : 'ERRO'} ${regra} ${path.relative(DEFEITOS, arquivo).replaceAll('\\', '/')}:${i + 1}`))))

  test('no arquivo e na linha certos, e nada além deles', () => {
    const r = conferir(DEFEITOS)
    assert.deepEqual(resumo(r.achados), esperados.sort())
    assert.equal(r.saida, 1)
    assert.equal(r.erros, r.achados.filter((a) => a.nivel === 'ERRO').length)
    assert.equal(r.avisos, r.achados.filter((a) => a.nivel === 'AVISO').length)
  })

  test('toda regra do conferidor tem um defeito plantado (a de segredo é testada mais abaixo)', () => {
    const plantadas = new Set(esperados.map((e) => e.split(' ')[1]))
    const { regras } = conferir(DEFEITOS)
    assert.deepEqual(regras.filter((r) => !plantadas.has(r)), ['segredo-no-codigo'])
  })

  test('todo achado diz o que está errado e como corrigir', () => {
    for (const a of conferir(DEFEITOS).achados) {
      assert.ok(a.problema.length > 20, a.regra)
      assert.ok(a.correcao.length > 10, a.regra)
    }
  })

  test('arquivo guardado no Storage não tem coluna da empresa: a correção fala da pasta', () => {
    const deArquivo = conferir(DEFEITOS).achados.find((a) => a.problema.includes('contratos_ler'))
    assert.match(deArquivo.correcao, /storage\.foldername\(name\)/)
    assert.doesNotMatch(deArquivo.correcao, /empresa_id/)
  })

  test('com erro em SQL, lembra que migration publicada se conserta com outra', () => {
    assert.match(rodar([DEFEITOS]).texto, /publicada não se edita: o conserto vai numa migration nova/)
    const soCodigo = projeto({ 'a.tsx': `'use client'\nconst x = process.env.SUPABASE_SECRET_KEY` })
    assert.doesNotMatch(rodar([soCodigo]).texto, /migration nova/)
  })

  test('na tela aparecem o nível, a regra, o lugar, a contagem e o que ele não confere', () => {
    const { saida, texto } = rodar([DEFEITOS])
    assert.equal(saida, 1)
    assert.match(texto, /^ERRO +tabela-sem-rls +supabase\/migrations\/20260101090000_inicio\.sql:\d+$/m)
    assert.match(texto, /^AVISO +webhook-sem-assinatura +app\/api\/webhooks\/whatsapp\/route\.ts:4$/m)
    const { erros, avisos } = conferir(DEFEITOS)
    assert.match(texto, new RegExp(`${erros} erros e ${avisos} avisos`))
    assert.match(texto, /não é garantia de segurança/)
    assert.match(texto, /não confere/i)
  })
})

describe('não acusa o que está certo', () => {
  test('nada nos modelos nem no resto da própria skill', () => {
    for (const pasta of [path.join(SKILL, 'modelos'), SKILL]) {
      const r = conferir(pasta)
      assert.deepEqual(resumo(r.achados), [], pasta)
      assert.equal(r.saida, 0)
    }
  })

  test('SQL exportado do painel, com aspas, maiúsculas e nomes esquisitos', () => {
    const r = comSql(`
CREATE TABLE IF NOT EXISTS "public"."pedidos" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "empresa_id" "uuid" NOT NULL,
    "valor_centavos" bigint NOT NULL,
    "latitude" double precision,
    "criado_em" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "valor_ok" CHECK (("valor_centavos" >= 0))
);
ALTER TABLE "public"."pedidos" OWNER TO "postgres";
ALTER TABLE ONLY "public"."pedidos" ADD CONSTRAINT "pedidos_pkey" PRIMARY KEY ("id");
CREATE POLICY "Ler; só (a própria) empresa, sempre" ON "public"."pedidos" FOR SELECT TO "authenticated" USING (("empresa_id" IN ( SELECT "privado"."empresas_onde_sou"('dono'::"text"))));
ALTER TABLE "public"."pedidos" ENABLE ROW LEVEL SECURITY;
GRANT ALL ON TABLE "public"."pedidos" TO "authenticated";
CREATE OR REPLACE FUNCTION "public"."entrar"("p_codigo" "text", "p_nome" "text" DEFAULT 'a, b'::"text") RETURNS "uuid" LANGUAGE "sql" SECURITY DEFINER SET "search_path" TO '' AS $_$ select $1::uuid $_$;
REVOKE ALL ON FUNCTION "public"."entrar"("p_codigo" "text", "p_nome" "text") FROM PUBLIC;
REVOKE ALL ON FUNCTION "public"."entrar"("p_codigo" "text", "p_nome" "text") FROM "anon";
CREATE VIEW "public"."por_mes" WITH ("security_invoker"='on') AS SELECT 1;
`)
    assert.deepEqual(resumo(r.achados), [])
  })

  test('o que está em comentário, em texto ou dentro de uma função não é tabela', () => {
    const r = comSql(`
/* create table public.rascunho (valor money); */
-- create policy x on public.empresas using (true);
comment on table public.empresas is 'create table public.fantasma (valor money); it''s';
create function privado.f() returns trigger language plpgsql as $corpo$
begin
  create temp table t (quando timestamp, valor money);
  return new; -- 'aspas soltas
end $corpo$;
create temp table so_nesta_conexao (valor money);
create policy servidor on public.empresas to service_role using (true);
create policy trava on public.empresas as restrictive to authenticated using (true);
`)
    assert.deepEqual(resumo(r.achados), [])
  })

  test('tabela só do servidor não precisa de política, e a coluna da empresa pode ter outro nome', () => {
    const r = comSql(`
create table public.tokens (id uuid primary key, organization_id uuid not null references public.empresas (id));
alter table public.tokens enable row level security;
revoke all on public.tokens from public, anon, authenticated;
grant select, insert on public.tokens to service_role;
`)
    assert.deepEqual(resumo(r.achados), [])
  })

  test('SQL que ele não entende não derruba a conferência do resto', () => {
    const r = comSql(`
drop table :tabela;
drop view if exists {{ nome }};
drop function 1;
grant select on ... to authenticated;
alter function (x) set search_path = '';
select 'texto sem fim;
`)
    assert.deepEqual(resumo(r.achados), [])
  })

  test('chave que pode ir para o navegador, rota que confere a assinatura e comentário', () => {
    const r = conferir(projeto({
      'lib/a.ts': `// nunca: process.env.NEXT_PUBLIC_SERVICE_ROLE_KEY
        export const a = [process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, process.env.NEXT_PUBLIC_MAPBOX_TOKEN]`,
      'lib/servidor.ts': `import 'server-only'\nexport const chave = process.env.SUPABASE_SECRET_KEY`,
      'app/api/webhook/route.ts': `import { conferirAssinatura } from '@/lib/assinatura'\nexport async function POST(p) { if (!conferirAssinatura(p)) return new Response(null, { status: 401 }) }`,
      'app/webhooks/page.tsx': `export default function Pagina() { return <p>POST</p> }`,
    }))
    assert.deepEqual(resumo(r.achados), [])
  })
})

describe('vale o estado final, porque migration publicada não se edita', () => {
  const DEPOIS = 'supabase/migrations/20260102000000_depois.sql'
  const RUIM = `
create table public.notas (id uuid primary key, empresa_id uuid not null, valor float, quando timestamp);
alter table public.notas enable row level security;
grant select on public.notas to authenticated;
create policy notas_ler on public.notas for select to authenticated using (true);
create function public.f(p uuid) returns int language sql security definer as $$ select 1 $$;
create view public.v as select 1;
`

  test('o defeito consertado numa migration depois some da lista', () => {
    assert.equal(comSql(RUIM).erros, 6)
    const r = comSql(RUIM, { [DEPOIS]: `
drop policy "notas_ler" on public.notas;
create policy notas_ler on public.notas for select to authenticated using (empresa_id in (select privado.empresas_onde_sou('dono')));
alter table public.notas alter column valor type bigint using (valor * 100)::bigint, alter quando type timestamptz;
alter function public.f(uuid) set search_path = '';
revoke execute on function public.f(uuid) from public, anon;
alter view public.v set (security_invoker = on);
` })
    assert.deepEqual(resumo(r.achados), [])
  })

  test('política refeita com alter policy, tabela apagada e tabela com outro nome', () => {
    const r = comSql(RUIM, { [DEPOIS]: `
alter policy notas_ler on public.notas using (empresa_id in (select privado.empresas_onde_sou('dono')));
alter table public.notas drop column valor, drop column quando;
alter table public.notas rename to anotacoes;
drop function public.f(uuid);
drop view public.v;
create table public.erro (id int);
drop table if exists public.erro;
` })
    assert.deepEqual(resumo(r.achados), [])
  })

  test('função recriada com outros argumentos é outra função, e nasce aberta', () => {
    const f = (args) => `create or replace function public.g(${args}) returns int language sql security definer set search_path = '' as $$ select 1 $$;`
    const sql = `${f('a uuid')}\nrevoke all on function public.g(uuid) from public, anon;\n${f('a uuid')}\n`
    assert.deepEqual(resumo(comSql(sql).achados), [])
    const r = comSql(`${sql}${f('a uuid, b text')}`)
    assert.deepEqual(resumo(r.achados), [`ERRO funcao-sem-revoke ${MIGRATION}:${(CERTA + sql).split('\n').length}`])
  })

  test('grant e revoke em tudo de uma vez também contam', () => {
    const r = comSql(`
create table public.notas (id uuid primary key, empresa_id uuid not null);
alter table public.notas enable row level security;
create policy notas_ler on public.notas for select to authenticated using (empresa_id in (select privado.empresas_onde_sou('dono')));
grant select on all tables in schema public to authenticated;
create function public.f() returns int language sql security definer set search_path = '' as $$ select 1 $$;
revoke execute on all functions in schema public from public, anon;
`)
    assert.deepEqual(resumo(r.achados), [])
  })

  test('tabela criada dentro de um bloco "do" também é vista', () => {
    const r = comSql(`do $$ begin
  if not exists (select 1) then
    create table public.escondida (id uuid primary key);
  end if;
end $$;`)
    assert.deepEqual(r.achados.map((a) => a.regra).sort(), ['tabela-sem-empresa', 'tabela-sem-grant', 'tabela-sem-rls'])
    assert.equal(r.achados[0].linha, linhaDe(`${CERTA}do $$ begin\n  if not exists (select 1) then\n    create`, '    create'))
  })
})

describe('exceção', () => {
  const tabela = (acima) => `${acima}
create table public.precos (id uuid primary key);
alter table public.precos enable row level security;
revoke all on public.precos from public, anon, authenticated;
grant select on public.precos to authenticated;
create policy precos_ler on public.precos for select to authenticated using (id is not null);
`
  test('com motivo, na linha de cima, vale', () => {
    assert.deepEqual(comSql(tabela('-- conferir: ok tabela-sem-empresa (lista de planos, igual para todas)')).achados, [])
  })

  test('só vale para a regra escrita e para a linha de baixo', () => {
    assert.deepEqual(comSql(tabela('-- conferir: ok tabela-sem-grant (motivo)')).achados.map((a) => a.regra), ['tabela-sem-empresa'])
    assert.deepEqual(comSql(tabela('-- conferir: ok tabela-sem-empresa (motivo)\n')).achados.map((a) => a.regra), ['tabela-sem-empresa'])
  })

  test('sem motivo não vale, e é erro', () => {
    for (const acima of ['-- conferir: ok tabela-sem-empresa', '-- conferir: ok tabela-sem-empresa ()', '-- conferir: ok tabela-sem-empresa (  )', '-- conferir: ok']) {
      assert.deepEqual(comSql(tabela(acima)).achados.map((a) => a.regra).sort(), ['excecao-invalida', 'tabela-sem-empresa'], acima)
    }
  })

  test('duas exceções, uma em cima da outra', () => {
    const sql = `-- conferir: ok tabela-sem-empresa (igual para todas)
-- conferir: ok tabela-sem-grant (só o servidor lê, e o grant dele vem do padrão do projeto)
-- conferir: ok tabela-sem-rls (exemplo)
create table public.precos (id uuid primary key);`
    assert.deepEqual(comSql(sql).achados, [])
  })

  test('vale também em código', () => {
    const r = conferir(projeto({
      'app/api/webhook/route.ts': `// conferir: ok webhook-sem-assinatura (o fornecedor não assina; a rota só aceita o IP dele)\nexport async function POST() {}`,
    }))
    assert.deepEqual(r.achados, [])
  })
})

// Texto com cara de chave não entra no repositório: o GitHub barra o envio. Aqui ele nasce em pedaços.
const base64url = (dados) => Buffer.from(JSON.stringify(dados)).toString('base64url')
const jwt = (role) => [base64url({ alg: 'HS256', typ: 'JWT' }), base64url({ iss: 'supabase', role, exp: 1 }), 'x7'.repeat(20)].join('.')
const encher = (n) => 'aB3dE6gH9jK2mN5pQ8rS1tU4vW7xY0z'.repeat(9).slice(0, n)
const CHAVES = {
  'chave secreta do Supabase': `sb_${'secret'}_${encher(22)}_${encher(8)}`,
  'chave service_role do Supabase': jwt('service_role'),
  'chave da Anthropic': `sk-${'ant'}-api03-${encher(80)}`,
  'chave da OpenAI': `sk-${'proj'}-${encher(60)}`,
  'chave do Google': `AI${'za'}${encher(35)}`,
  'chave da Groq': `gs${'k_'}${encher(52)}`,
  'token do GitHub': `gh${'p_'}${encher(36)}`,
  'chave secreta da Stripe': `sk_${'live'}_${encher(30)}`,
  'segredo de webhook da Stripe': `wh${'sec_'}${encher(32)}`,
  'chave da Resend': `re_${encher(8)}_${encher(24)}`,
  'token da Meta': `EA${'A'}${encher(120)}`,
  'token do Mercado Pago': `APP_${'USR'}-1234567890123456-010203-${'ab12'.repeat(8)}-987654321`,
  'chave do Asaas': `$aa${'ct_'}prod_${encher(60)}`,
  'chave da Amazon': `AK${'IA'}IOSFODNN7EXAMPLF`,
  'chave privada': `-----BEGIN ${'PRIVATE'} KEY-----`,
  'senha do banco': `postgresql://postgres:${encher(16)}@db.exemplo.supabase.co:5432/postgres`,
}

// Nem inteiro nem em pedaço: 12 letras seguidas já ajudam quem procura. Compara sem ligar para maiúscula nem para
// traço, porque o SQL lê nome de tabela em minúscula e o conferidor troca os sinais de um nome entre aspas.
function naoMostra(tipo, valor, tudo) {
  const igualar = (t) => t.toLowerCase().replace(/-/g, '_')
  assert.ok(!igualar(tudo).includes(igualar(valor)), `${tipo} apareceu inteiro`)
  for (let i = 0; i + 12 <= valor.length; i++) {
    const pedaco = valor.slice(i, i + 12)
    if (/^[\w$-]+$/.test(pedaco) && /\d/.test(pedaco)) assert.ok(!igualar(tudo).includes(igualar(pedaco)), `${tipo}: apareceu um pedaço`)
  }
}

describe('segredo', () => {
  test('escrito no código: diz o tipo e o lugar, e nunca mostra o valor', () => {
    for (const [tipo, valor] of Object.entries(CHAVES)) {
      const pasta = projeto({ 'lib/cliente.ts': `import x from 'x'\n\nexport const chave = '${valor}'\n` })
      const { achados, saida } = conferir(pasta)
      assert.deepEqual(resumo(achados), ['ERRO segredo-no-codigo lib/cliente.ts:3'], tipo)
      assert.equal(saida, 1)
      assert.ok(achados[0].problema.toLowerCase().includes(tipo.toLowerCase()), `${tipo}: ${achados[0].problema}`)
      for (const r of [rodar([pasta]), rodar([pasta, '--json'])]) naoMostra(tipo, valor, r.texto + r.erro)
    }
  })

  test('colado no lugar errado, onde o achado repete um nome do projeto, também não aparece', () => {
    for (const [tipo, valor] of Object.entries(CHAVES)) {
      // Sem aspas, só o que o Postgres aceita como nome.
      for (const nome of [`"${valor}"`, ...(/^[a-z_]\w*$/i.test(valor) ? [valor] : [])]) {
        const pasta = projeto({
          [MIGRATION]: `create table public.${nome} (${nome} money,\n  quando timestamp);\n`,
          'lib/a.ts': `// conferir: ok ${valor}\nexport {}\n`,
        })
        const { achados } = conferir(pasta)
        const regras = new Set(achados.map((a) => a.regra))
        for (const r of ['segredo-no-codigo', 'dinheiro-quebrado', 'data-sem-fuso', 'tabela-sem-rls', 'excecao-invalida']) assert.ok(regras.has(r), `${tipo}: ${r}`)
        assert.equal(achados.find((a) => a.regra === 'data-sem-fuso').linha, 2, 'cobrir o segredo não muda a linha do achado')
        for (const r of [rodar([pasta]), rodar([pasta, '--json'])]) naoMostra(tipo, valor, r.texto + r.erro)
      }
    }
  })

  // Quem está começando cola a chave onde ia o nome da variável, e o achado repete esse nome.
  test('colado no nome da variável também não aparece', () => {
    for (const [tipo, valor] of Object.entries(CHAVES)) {
      const pasta = projeto({
        'app/tela.tsx': `'use client'\nconst a = process.env.SECRET_${valor}\nconst b = process.env['SECRET_${valor}']\nconst c = process.env.NEXT_PUBLIC_SECRET_${valor}\n`,
        '.env.local': `NEXT_PUBLIC_SECRET_${valor}=${CHAVES['chave da Anthropic']}\n`,
        '.gitignore': '.env*\n',
      })
      const lugares = resumo(conferir(pasta).achados)
      for (const linha of [2, 3, 4]) assert.ok(lugares.includes(`ERRO segredo-no-codigo app/tela.tsx:${linha}`), `${tipo}: linha ${linha}`)
      for (const lugar of ['app/tela.tsx:4', '.env.local:1']) assert.ok(lugares.includes(`ERRO chave-secreta-no-navegador ${lugar}`), `${tipo}: ${lugar}`)
      for (const r of [rodar([pasta]), rodar([pasta, '--json'])]) naoMostra(tipo, valor, r.texto + r.erro)
    }
  })

  test('nem no nome do arquivo', () => {
    const valor = CHAVES['chave secreta do Supabase']
    const pasta = projeto({ [`lib/${valor}.ts`]: `const x = '${valor}'\n` })
    const { achados } = conferir(pasta)
    assert.deepEqual(resumo(achados), [`ERRO segredo-no-codigo lib/${'x'.repeat(valor.length)}.ts:1`])
    for (const r of [rodar([pasta]), rodar([pasta, '--json'])]) naoMostra('nome do arquivo', valor, r.texto + r.erro)

    const grande = projeto({ 'a.ts': 'export {}\n', [`${valor}.sql`]: ' '.repeat(1024 * 1024 + 1) })
    assert.equal(conferir(grande).pulados.length, 1)
    for (const r of [rodar([grande]), rodar([grande, '--json'])]) naoMostra('arquivo pulado', valor, r.texto + r.erro)
  })

  test('nem no nome de arquivo ou de pasta que aparece no meio de uma frase', () => {
    const valor = CHAVES['chave secreta do Supabase']
    const pasta = path.join(projeto({
      [`${valor}/supabase/migrations/1_tabela.sql`]: 'create table public.notas (id uuid);\n',
      [`${valor}/supabase/migrations/2_${valor}.sql`]: 'alter table public.notas enable row level security;\n',
    }), valor)
    assert.ok(conferir(pasta).achados.some((a) => a.nivel === 'AVISO' && a.regra === 'tabela-sem-rls'), 'falta o aviso que cita o outro arquivo')
    const inexistente = path.join(pasta, 'nao-existe')
    for (const args of [[pasta], [pasta, '--json'], [inexistente]]) {
      const r = rodar(args)
      naoMostra(args.at(-1), valor, r.texto + r.erro)
    }
  })

  test('também em SQL, em documento, em exemplo de .env e em fluxo do GitHub', () => {
    const valor = CHAVES['chave secreta do Supabase']
    for (const nome of ['supabase/seed.sql', 'supabase/config.jsonc', 'docs/nota.md', '.env.example', '.github/workflows/a.yml', 'config.json']) {
      const r = conferir(projeto({ [nome]: `a\nb "${valor}"\n` }))
      assert.deepEqual(resumo(r.achados), [`ERRO segredo-no-codigo ${nome}:2`])
    }
  })

  test('chave que pode ser pública, exemplo e senha do banco local não contam', () => {
    const r = conferir(projeto({
      'a.ts': `const x = ['${jwt('anon')}', 'sb_publishable_${encher(22)}', 'sk-...', 'sb_secret_...', 'postgresql://postgres:postgres@127.0.0.1:54322/postgres', 'postgresql://postgres:[YOUR-PASSWORD]@db.x.supabase.co:5432/postgres']`,
    }))
    assert.deepEqual(r.achados, [])
  })

  test('no .env de verdade o segredo está no lugar certo, mas com prefixo público não', () => {
    const env = `SUPABASE_SECRET_KEY=${CHAVES['chave secreta do Supabase']}\nNEXT_PUBLIC_SUPABASE_URL=https://x.supabase.co\nNEXT_PUBLIC_SUPABASE_ANON_KEY=${jwt('service_role')}\n`
    const pasta = projeto({ '.env.local': env, '.gitignore': '.env*\n' })
    const { achados } = conferir(pasta)
    assert.deepEqual(resumo(achados), ['ERRO chave-secreta-no-navegador .env.local:3'])
    assert.ok(!rodar([pasta]).texto.includes(jwt('service_role').slice(-20)))
  })
})

describe('.env e .gitignore', () => {
  const com = (gitignore, env = '.env.local') => conferir(projeto({ [env]: 'A=1\n', ...(gitignore == null ? {} : { '.gitignore': gitignore }) })).achados
  test('coberto', () => {
    for (const g of ['.env*\n', '.env.local', '.env\n.env.*\n!.env.example\n', '*.local\r\n', '/.env.local\n', '**/.env.local\n']) {
      assert.deepEqual(com(g), [], g)
    }
  })
  test('descoberto', () => {
    for (const g of [null, '', 'node_modules\n', '# .env.local\n', '.env\n', '.env*\n!.env.local\n', '.env.local/\n']) {
      assert.deepEqual(resumo(com(g)), ['ERRO env-fora-do-gitignore .env.local:1'], String(g))
    }
  })
  test('exemplo de .env vai para o Git mesmo, e subpasta também é conferida', () => {
    assert.deepEqual(com('', '.env.example'), [])
    assert.deepEqual(com('.env*', 'apps/web/.env'), [])
    assert.deepEqual(resumo(com('/.env', 'apps/web/.env')), ['ERRO env-fora-do-gitignore apps/web/.env:1'])
  })
})

describe('por onde ele anda', () => {
  test('não entra em node_modules, .git, .next, na própria skill instalada nem em atalho de pasta', () => {
    const ruim = 'create table public.x (valor money);'
    const pasta = projeto({
      [MIGRATION]: CERTA,
      'node_modules/a/x.sql': ruim, '.git/x.sql': ruim, '.next/x.sql': ruim, '.claude/skills/s/x.sql': ruim, '.agents/skills/s/x.sql': ruim,
    })
    const fora = projeto({ 'x.sql': ruim })
    symlinkSync(fora, path.join(pasta, 'atalho'), 'junction')
    symlinkSync(pasta, path.join(pasta, 'volta'), 'junction')
    assert.deepEqual(conferir(pasta).achados, [])
  })

  test('fim de linha do Windows, marca de UTF-8 e UTF-16 do PowerShell não mudam a linha do achado', () => {
    const sql = `${CERTA}create table public.notas (id uuid primary key,\n  empresa_id uuid not null,\n  valor money);\nalter table public.notas enable row level security;\ngrant select on public.notas to service_role;\n`
    const esperado = [`ERRO dinheiro-quebrado ${MIGRATION}:${linhaDe(sql, '  valor money')}`]
    const windows = sql.replaceAll('\n', '\r\n')
    for (const [nome, conteudo] of Object.entries({
      unix: sql, windows, 'utf-8 com marca': '\ufeff' + windows, 'utf-16': Buffer.from('\ufeff' + windows, 'utf16le'),
    })) {
      assert.deepEqual(resumo(conferir(projeto({ [MIGRATION]: conteudo, ...TESTE })).achados), esperado, nome)
    }
  })

  test('arquivo enorme é pulado, e ele avisa que pulou', () => {
    const pasta = projeto({ 'a.ts': 'export {}', 'supabase/seed.sql': '-- x\n'.repeat(300_000) })
    assert.deepEqual(conferir(pasta).pulados.map((p) => p.arquivo), ['supabase/seed.sql'])
    assert.match(rodar([pasta]).texto, /supabase\/seed\.sql/)
  })
})

describe('linha de comando', () => {
  test('0 sem erro, e aviso não derruba', () => {
    assert.equal(rodar([projeto({ [MIGRATION]: CERTA })]).saida, 0)
    const soAviso = projeto({ 'app/api/webhook/route.ts': 'export async function POST() {}' })
    const r = rodar([soAviso])
    assert.equal(r.saida, 0)
    assert.match(r.texto, /0 erros e 1 aviso\b/)
  })

  test('sem dizer a pasta, confere a pasta atual', () => {
    const r = rodar([], { cwd: DEFEITOS })
    assert.equal(r.saida, 1)
    assert.match(r.texto, /tabela-sem-rls/)
  })

  test('2 para uso errado, com a explicação', () => {
    const vazia = projeto({})
    const casos = [['pasta-que-nao-existe'], [CONFERIR], ['--opcao'], ['--json', '--opcao'], [DEFEITOS, SKILL], [vazia]]
    for (const args of casos) {
      const r = rodar(args)
      assert.equal(r.saida, 2, args.join(' '))
      assert.equal(r.texto, '', 'nada na saída normal, para não quebrar quem lê o JSON')
      assert.match(r.erro, /node conferir\.mjs \[pasta\] \[--json\]/)
    }
  })
})

describe('RN-05: só lê', () => {
  test('nada muda na pasta conferida', () => {
    // Copia lendo e escrevendo: o cpSync do Node 24 derruba o processo no Windows quando o caminho tem acento.
    const copia = arquivosDe(DEFEITOS).map((a) => [path.relative(DEFEITOS, a), readFileSync(a)])
    const pasta = projeto({ '.env.local': 'A=1', ...Object.fromEntries(copia) })
    const foto = () => arquivosDe(pasta).map((a) => [a, statSync(a).mtimeMs, readFileSync(a, 'utf8')])
    const antes = foto()
    for (const r of [rodar([pasta]), rodar([pasta, '--json'])]) {
      assert.equal(r.saida, 1, r.erro)
      assert.match(r.texto, /tabela-sem-rls/)
    }
    assert.deepEqual(foto(), antes)
  })

  test('funciona igual com o Node proibido de gravar e de abrir outro programa', () => {
    const livre = rodar([DEFEITOS])
    const preso = rodar([DEFEITOS], { antes: ['--permission', '--allow-fs-read=*'] })
    assert.match(livre.texto, /tabela-sem-rls/)
    assert.equal(preso.saida, livre.saida, preso.erro)
    assert.equal(preso.texto, livre.texto)
  })

  test('só importa leitura de arquivo: nem rede, nem escrita, nem outro programa', () => {
    const codigo = readFileSync(CONFERIR, 'utf8')
    const imports = [...codigo.matchAll(/^import (.+) from '(.+)'$/gm)].map(([, o, de]) => `${de}: ${o}`)
    assert.deepEqual(imports, ["node:fs: { readdirSync, readFileSync, statSync }", 'node:path: path'])
    assert.doesNotMatch(codigo, /\bimport\s*\(|\brequire\b|\bfetch\s*\(|\bWebSocket\b|process\.(binding|dlopen)/)
  })
})
