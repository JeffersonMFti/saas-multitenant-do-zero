// Quem confere o conferente? Cada teste daqui estraga a fundação de propósito e exige que o teste de
// isolamento acuse o estrago. Se um defeito passar, o teste-modelo não serve para proteger ninguém.
import test, { describe } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  conferirCatalogo, conferirPapeis, conferirTabela, criarBanco, lerMigrations, semear, tabelasDoPublico, EXCECOES, PODE,
} from '../saas-multitenant-do-zero/modelos/banco-de-teste.mjs'

const RAIZ = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const MODELOS = path.join(RAIZ, 'saas-multitenant-do-zero', 'modelos')

async function problemasCom(defeito, opcoes = {}) {
  const banco = await criarBanco({ migrations: [...lerMigrations(), { nome: 'defeito.sql', sql: defeito }], ...opcoes })
  try {
    const cena = await semear(banco)
    const problemas = [...await conferirCatalogo(banco), ...await conferirPapeis(banco, cena)]
    for (const { nome, tipo } of await tabelasDoPublico(banco)) {
      if (tipo === 'r' && PODE[nome]) problemas.push(...await conferirTabela(banco, cena, nome))
    }
    return problemas
  } finally {
    await banco.close()
  }
}

// Todo defeito esperado aparece, e nada além do esperado aparece.
function acusou(problemas, esperados) {
  const lista = problemas.join('\n')
  for (const esperado of esperados) assert.match(lista, esperado)
  const sobrando = problemas.filter((p) => !esperados.some((e) => e.test(p)))
  assert.deepEqual(sobrando, [], 'acusou o que não estava estragado')
}

describe('o teste de isolamento acusa a fundação estragada', () => {
  test('tabela nova sem cuidado nenhum', async () => {
    acusou(await problemasCom(`
      create table public.tarefas (
        id uuid primary key default gen_random_uuid(),
        empresa_id uuid references public.empresas (id),
        contato_id uuid references public.contatos (id)
      );
      create table public.notas (id uuid primary key, texto text);
      alter table public.notas enable row level security;
      create view public.resumo as select empresa_id, count(*) as total from public.negocios group by 1;
      create materialized view public.resumo_do_mes as select empresa_id from public.negocios;
      create function public.abrir_tudo() returns setof public.contatos
        language sql security definer as 'select * from public.contatos';
    `), [
      /^tarefas: a RLS está desligada/m,
      /^tarefas: empresa_id aceita nulo/m,
      /^tarefas: tabela nova sem linha em PODE/m,
      /^tarefas: a chave \S+ aponta para contatos sem levar a empresa_id/m,
      /^notas: não tem empresa_id/m,
      /^resumo: a view lê por cima da RLS/m,
      /^resumo_do_mes: view materializada/m,
      /^public\.abrir_tudo: security definer sem search_path/m,
      /^public\.abrir_tudo: quem não entrou na conta consegue chamar/m,
      /^public\.abrir_tudo: passa por cima da RLS, e qualquer conta consegue chamar/m,
    ])
  })

  // O defeito mais comum em função feita com pressa: confere o login, e não a empresa.
  test('função com poder de dono que só pergunta se a pessoa entrou', async () => {
    acusou(await problemasCom(`
      create function public.painel_da_empresa(p_empresa uuid) returns setof public.contatos
        language plpgsql security definer set search_path = '' as $$
        begin
          if auth.uid() is null then raise exception 'Entre na sua conta.' using errcode = '42501'; end if;
          return query select c.* from public.contatos c where c.empresa_id = p_empresa;
        end $$;
      revoke all on function public.painel_da_empresa(uuid) from public, anon;
      grant execute on function public.painel_da_empresa(uuid) to authenticated;
    `), [/^public\.painel_da_empresa: passa por cima da RLS, e qualquer conta consegue chamar/m])
  })

  // O Supabase recomenda guardar função com poder num esquema que a API não mostra. Esconder não é conferir: basta um
  // atalho em `public`, sem poder nenhum, para qualquer conta chegar nela.
  test('função com poder guardada em privado, com um atalho em public até ela', async () => {
    acusou(await problemasCom(`
      create function privado.contatos_da_empresa(p_empresa uuid) returns setof public.contatos
        language sql stable security definer set search_path = ''
        as $$ select c.* from public.contatos c where c.empresa_id = p_empresa $$;
      create function public.contatos_da_empresa(p_empresa uuid) returns setof public.contatos
        language sql stable set search_path = '' as $$ select * from privado.contatos_da_empresa(p_empresa) $$;
    `), [/^privado\.contatos_da_empresa: passa por cima da RLS, e qualquer conta consegue chamar/m])
  })

  test('explicar a função de public não absolve a de mesmo nome em privado', async (t) => {
    EXCECOES.funcoesComPoder.painel = 'só responde a quem é da empresa'
    t.after(() => { delete EXCECOES.funcoesComPoder.painel })
    acusou(await problemasCom(`
      create function public.painel() returns integer language sql security definer set search_path = '' as 'select 1';
      revoke all on function public.painel() from public, anon;
      grant execute on function public.painel() to authenticated;
      create function privado.painel() returns integer language sql security definer set search_path = '' as 'select 1';
    `), [/^privado\.painel: passa por cima da RLS, e qualquer conta consegue chamar/m])
  })

  test('view e tabela guardadas em privado, com um atalho em public até elas', async () => {
    acusou(await problemasCom(`
      create view privado.todos_os_contatos as select * from public.contatos;
      grant select on privado.todos_os_contatos to authenticated;
      create function public.lista() returns setof privado.todos_os_contatos
        language sql stable set search_path = '' as 'select * from privado.todos_os_contatos';
      create table privado.resumos (empresa_id uuid, total bigint);
      grant select (total) on privado.resumos to authenticated;
      create table privado.rascunhos (empresa_id uuid);
      grant delete on privado.rascunhos to authenticated;
    `), [/^privado\.todos_os_contatos: a pessoa alcança/m, /^privado\.resumos: a pessoa alcança/m, /^privado\.rascunhos: a pessoa alcança/m])
  })

  test('tabela guardada em privado sem grant para a pessoa não pede nada', async () => {
    acusou(await problemasCom(`
      create table privado.so_do_servidor (empresa_id uuid);
      grant all on privado.so_do_servidor to service_role;
      create schema interno;
      create table interno.relatorio (empresa_id uuid);
      grant select on interno.relatorio to authenticated;
    `), [])
  })

  test('função com poder que ninguém de fora consegue chamar não pede explicação', async () => {
    acusou(await problemasCom(`
      create schema interno;
      create function interno.recalcular(p_empresa uuid) returns bigint
        language sql stable security definer set search_path = ''
        as $$ select count(*) from public.contatos c where c.empresa_id = p_empresa $$;
      create function public.anotar_mudanca() returns trigger
        language plpgsql security definer set search_path = '' as $$ begin return new; end $$;
      create trigger anotar_mudanca after update on public.contatos for each row execute function public.anotar_mudanca();
    `), [])
  })

  // Num comando sem `where`, o Postgres não consulta a política de ler. É ela que escondia estas duas.
  test('política de alterar ou de apagar aberta demais, escondida pela de ler', async () => {
    acusou(await problemasCom(`
      alter table public.contatos add column endereco text not null default gen_random_uuid()::text unique;
      revoke update on public.contatos from authenticated;
      grant update (endereco) on public.contatos to authenticated;
      create policy alterar_solto on public.contatos for update to authenticated using (true) with check (true);
      create policy apagar_solto on public.negocios for delete to authenticated using (auth.uid() is not null);
      create policy apagar_solto on public.membros for delete to authenticated
        using (exists (select 1 from privado.empresas_onde_sou('dono', 'gestor', 'atendente')));
      grant update on public.membros to authenticated;
      create policy alterar_solto on public.membros for update to authenticated
        using (exists (select 1 from privado.empresas_onde_sou('dono')))
        with check (exists (select 1 from privado.empresas_onde_sou('dono')));
    `), [
      /^contatos: quem entrou e não tem empresa conseguiu alterar na empresa B, com um comando sem where/m,
      /^contatos: o atendente da empresa A conseguiu alterar na empresa B, com um comando sem where/m,
      /^contatos: .* conseguiu alterar na empresa B, com um comando sem where/m,
      /^negocios: o gestor da empresa A conseguiu apagar na empresa B, com um comando sem where/m,
      /^negocios: .* conseguiu apagar na empresa B, com um comando sem where/m,
      /^negocios: o atendente não deveria apagar, e conseguiu/m,
      // Ser de alguma empresa não é ser desta. Nesta tabela, a linha do intruso precisa existir para o ataque valer.
      /^membros: o dono da empresa A conseguiu apagar na empresa B, com um comando sem where/m,
      /^membros: o dono da empresa A conseguiu alterar na empresa B, com um comando sem where/m,
      /^membros: o (gestor|atendente) da empresa A conseguiu apagar na empresa B, com um comando sem where/m,
      /^membros: o gestor tirou um dono/m,
      /^membros: o atendente tirou alguém da equipe/m,
    ])
  })

  // O atendente não lê os avisos. Por isso o comando dele com `where` não acha linha nenhuma, e parecia barrado.
  test('papel da própria empresa que altera e apaga o que nem consegue ler', async () => {
    acusou(await problemasCom(`
      grant update (corpo), delete on public.eventos_recebidos to authenticated;
      create policy alterar_solto on public.eventos_recebidos for update to authenticated
        using (empresa_id in (select privado.empresas_onde_sou('atendente')));
      create policy apagar_solto on public.eventos_recebidos for delete to authenticated
        using (empresa_id in (select privado.empresas_onde_sou('atendente')));
    `), [
      /^eventos_recebidos: o atendente não deveria alterar, e conseguiu com um comando sem where/m,
      /^eventos_recebidos: o atendente não deveria apagar, e conseguiu com um comando sem where/m,
    ])
  })

  test('RLS desligada, política aberta, política que só pergunta se a pessoa entrou', async () => {
    acusou(await problemasCom(`
      alter table public.contatos disable row level security;
      create policy aberta on public.negocios for select to authenticated using (true);
      create policy so_login on public.eventos_recebidos for select to authenticated using (auth.uid() is not null);
    `), [
      /^contatos: a RLS está desligada/m,
      /^contatos: o dono da empresa A conseguiu ler na empresa B/m,
      /^contatos: quem entrou e não tem empresa conseguiu criar na empresa B/m,
      /^contatos: o atendente da empresa A conseguiu alterar na empresa B/m,
      /^contatos: o gestor da empresa A conseguiu apagar na empresa B/m,
      /^contatos: .* conseguiu (ler|criar|alterar|apagar) na empresa B/m,
      /^contatos: o atendente não deveria apagar, e conseguiu/m,
      /^negocios: o dono da empresa A conseguiu ler na empresa B/m,
      /^negocios: .* conseguiu ler na empresa B/m,
      /^eventos_recebidos: quem entrou e não tem empresa conseguiu ler na empresa B/m,
      /^eventos_recebidos: .* conseguiu ler na empresa B/m,
      /^eventos_recebidos: o atendente não deveria ler, e conseguiu/m,
    ])
  })

  test('sem a trava de mudar de empresa, com porta aberta para quem não entrou e sem o grant', async () => {
    acusou(await problemasCom(`
      drop trigger empresa_nao_muda on public.contatos;
      alter table public.negocios drop constraint negocios_empresa_id_contato_id_fkey;
      alter table public.negocios add foreign key (contato_id) references public.contatos (id);
      grant select, insert on public.fila_de_envio to anon;
      create policy vitrine on public.fila_de_envio to anon using (true) with check (true);
      revoke select on public.eventos_recebidos from authenticated;
    `), [
      /^contatos: o dono das duas conseguiu mover linha da A para a B/m,
      /^contatos: o servidor conseguiu mover linha da A para a B/m,
      /^negocios: a chave \S+ aponta para contatos sem levar a empresa_id/m,
      /^fila_de_envio: quem nem entrou na conta conseguiu ler na empresa B/m,
      /^fila_de_envio: quem nem entrou na conta conseguiu criar na empresa B/m,
      /^eventos_recebidos: o (dono|gestor) deveria ler na própria empresa e não conseguiu/m,
    ])
  })

  test('gestor que cria dono, atendente que se promove e empresa que fica sem dono', async () => {
    acusou(await problemasCom(`
      drop policy membros_criar on public.membros;
      create policy membros_criar on public.membros for insert to authenticated
        with check (empresa_id in (select privado.empresas_onde_sou('dono', 'gestor')));
      drop policy membros_alterar on public.membros;
      create policy membros_alterar on public.membros for update to authenticated
        using (usuario_id = (select auth.uid())) with check (true);
      drop trigger proteger_ultimo_dono on public.membros;
    `), [
      /^membros: o gestor colocou outro dono/m,
      /^membros: o gestor colocou outro gestor/m,
      /^membros: o gestor virou dono/m,
      /^membros: o atendente virou dono/m,
      /^membros: a empresa ficou sem dono/m,
      /^membros: o (gestor|atendente) não deveria alterar, e conseguiu/m,
    ])
  })

  test('gestor que promove, e gente que tira os outros da equipe', async () => {
    acusou(await problemasCom(`
      drop policy membros_alterar on public.membros;
      create policy membros_alterar on public.membros for update to authenticated
        using (empresa_id in (select privado.empresas_onde_sou('dono', 'gestor')))
        with check (empresa_id in (select privado.empresas_onde_sou('dono', 'gestor')));
      drop policy membros_apagar on public.membros;
      create policy membros_apagar on public.membros for delete to authenticated
        using (empresa_id in (select privado.empresas_onde_sou('dono', 'gestor', 'atendente')));
    `), [
      /^membros: o gestor virou dono/m,
      /^membros: o gestor promoveu o atendente/m,
      /^membros: o gestor tirou um dono/m,
      /^membros: o atendente tirou alguém da equipe/m,
      /^membros: o gestor não deveria alterar, e conseguiu/m,
    ])
  })

  test('tabela protegida e esquecida em semear() também reprova: tabela vazia não prova nada', async () => {
    const banco = await criarBanco()
    const cena = await semear(banco)
    await banco.query('delete from public.negocios')
    const problemas = await conferirTabela(banco, cena, 'negocios')
    await banco.close()
    assert.match(problemas.join(), /negocios: vazia para a empresa B/)
  })
})

// A recusa só vale como prova se a linha era válida. Aqui a gente da B precisa conseguir criar de verdade.
test('tabela protegida passa, seja qual for o tipo das colunas dela', async (t) => {
  const banco = await criarBanco({ migrations: [...lerMigrations(), { nome: 'de_tudo.sql', sql: `
    create type public.cor as enum ('azul', 'verde');
    create table public.de_tudo (
      id uuid primary key default gen_random_uuid(),
      numero bigint generated always as identity,
      empresa_id uuid not null references public.empresas (id) on delete cascade,
      lugar text not null, "Preço à vista" numeric(10, 2) not null, cor public.cor not null, ligado boolean not null,
      etiquetas text[] not null, campos jsonb not null, dia date not null, quando timestamptz not null,
      foto bytea not null, vazio text, codigo char(3) not null unique,
      dobro numeric generated always as ("Preço à vista" * 2) stored
    );
    create trigger empresa_nao_muda before update on public.de_tudo
      for each row execute function privado.empresa_nao_muda();
    alter table public.de_tudo enable row level security;
    revoke all on public.de_tudo from public, anon, authenticated;
    grant select, insert, update, delete on public.de_tudo to authenticated;
    grant select, update on public.de_tudo to service_role;
    create policy da_empresa on public.de_tudo to authenticated
      using (empresa_id in (select privado.empresas_onde_sou('dono', 'gestor', 'atendente')))
      with check (empresa_id in (select privado.empresas_onde_sou('dono', 'gestor', 'atendente')));
  ` }] })
  const TODOS = ['dono', 'gestor', 'atendente']
  PODE.de_tudo = { ler: TODOS, criar: TODOS, alterar: TODOS, apagar: TODOS }
  t.after(() => { delete PODE.de_tudo; return banco.close() })

  const cena = await semear(banco)
  for (const [codigo, empresa] of [['aaa', cena.A.id], ['bbb', cena.B.id]]) {
    await banco.query(`
      insert into public.de_tudo (empresa_id, lugar, "Preço à vista", cor, ligado, etiquetas, campos, dia, quando, foto, codigo)
      values ($1, $2, 19.90, 'verde', false, $3, '"só um texto"', '2026-02-28', '2026-02-28 23:59:59.123456-03', '\\x00ff', $4)`,
    [empresa, `aspas ' e " e \\ na mesma linha`, ['com, vírgula', 'com "aspas"'], codigo])
  }
  assert.deepEqual(await conferirTabela(banco, cena, 'de_tudo'), [])
})

describe('copiado para o projeto de uma pessoa', () => {
  // Pasta com espaço e acento de propósito: é assim que ela se chama no computador de muita gente.
  const montar = (migrations) => {
    const projeto = path.join(mkdtempSync(path.join(tmpdir(), 'saas-')), 'Área de Trabalho', 'meu crm')
    mkdirSync(path.join(projeto, 'supabase', 'migrations'), { recursive: true })
    mkdirSync(path.join(projeto, 'testes'))
    writeFileSync(path.join(projeto, 'package.json'), '{ "type": "module" }')
    copyFileSync(path.join(MODELOS, 'banco-de-teste.mjs'), path.join(projeto, 'testes', 'banco-de-teste.mjs'))
    copyFileSync(path.join(MODELOS, 'isolamento.teste.mjs'), path.join(projeto, 'testes', 'isolamento.test.mjs'))
    symlinkSync(path.join(RAIZ, 'node_modules'), path.join(projeto, 'node_modules'), 'junction')
    for (const [nome, sql] of Object.entries(migrations)) writeFileSync(path.join(projeto, 'supabase', 'migrations', nome), sql)
    return projeto
  }
  const rodar = (projeto) => {
    // Sem isto, o `node --test` de dentro acha que é parte do de fora e não roda nada.
    const { NODE_TEST_CONTEXT, ...ambiente } = process.env
    const r = spawnSync(process.execPath, ['--test'], { cwd: projeto, encoding: 'utf8', env: ambiente })
    rmSync(path.dirname(path.dirname(projeto)), { recursive: true, force: true })
    return { saida: r.status, texto: r.stdout + r.stderr }
  }
  const fundacao = readFileSync(path.join(MODELOS, 'fundacao.sql'), 'utf8')

  test('passa com a fundação, mesmo salva com fim de linha do Windows', () => {
    const { saida, texto } = rodar(montar({ '20261223120000_fundacao.sql': fundacao.replace(/\r?\n/g, '\r\n') }))
    assert.equal(saida, 0, texto)
    assert.match(texto, /pass 18/)
  })

  test('reprova quando uma migration nova cria tabela sem proteção', () => {
    const { saida, texto } = rodar(montar({
      '20261223120000_fundacao.sql': fundacao,
      '20261224090000_agenda.sql': 'create table public.agenda (id uuid primary key, empresa_id uuid not null);',
    }))
    assert.equal(saida, 1)
    assert.match(texto, /agenda: a RLS está desligada/)
    assert.match(texto, /agenda: tabela nova sem linha em PODE/)
  })
})
