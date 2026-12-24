// AC-01 e as regras de negócio da fundacao.sql: papéis, último dono, dinheiro, data, aviso repetido e fila.
// O isolamento entre empresas (AC-02) está em isolamento.test.mjs.
import test, { after, before, describe } from 'node:test'
import assert from 'node:assert/strict'
import { como, criarBanco, tentar } from '../saas-multitenant-do-zero/modelos/banco-de-teste.mjs'
import { decidirTentativa } from '../saas-multitenant-do-zero/modelos/tentativas.ts'

let banco
let contador = 0

before(async () => {
  banco = await criarBanco()
})
after(() => banco?.close())

const um = async (sql, valores) => (await banco.query(sql, valores)).rows[0]
const pessoa = async () => (await um('insert into auth.users (email) values ($1) returning id', [`p${++contador}@exemplo.test`])).id
const entrar = (empresa, quem, papel) =>
  banco.query('insert into public.membros (empresa_id, usuario_id, papel) values ($1, $2, $3)', [empresa, quem, papel])

async function novaEmpresa({ nome = 'Clínica Teste', fuso = 'America/Sao_Paulo' } = {}) {
  const dono = await pessoa()
  const id = await como(banco, dono, async (tx) =>
    (await tx.query('select public.criar_empresa($1, $2) as id', [nome, fuso])).rows[0].id)
  const gestor = await pessoa()
  const atendente = await pessoa()
  await entrar(id, gestor, 'gestor')
  await entrar(id, atendente, 'atendente')
  return { id, dono, gestor, atendente }
}
const novoContato = async (empresa, extra = {}) =>
  (await um('insert into public.contatos (empresa_id, nome, telefone, nao_enviar_desde) values ($1, $2, $3, $4) returning id',
    [empresa, extra.nome ?? 'Fulana', extra.telefone ?? null, extra.naoEnviarDesde ?? null])).id
const papelDe = async (empresa, quem) =>
  (await um('select papel from public.membros where empresa_id = $1 and usuario_id = $2', [empresa, quem]))?.papel

const recusou = (r, codigo, texto) => {
  assert.equal(r.codigo, codigo, `esperava ${codigo} e veio ${r.codigo ?? 'sucesso'}: ${r.erro ?? ''}`)
  if (texto) assert.match(r.erro, texto)
}

describe('AC-01: a migration entra num projeto vazio', () => {
  for (const expoeTudoSozinho of [false, true]) {
    test(`aplica sem erro (${expoeTudoSozinho ? 'projeto que abre tabela sozinho' : 'projeto que nasce fechado'})`, async () => {
      const novo = await criarBanco({ expoeTudoSozinho })
      const { rows } = await novo.query(`select tablename from pg_tables where schemaname = 'public' order by tablename`)
      await novo.close()
      assert.deepEqual(rows.map((r) => r.tablename),
        ['contatos', 'empresas', 'eventos_recebidos', 'fila_de_envio', 'membros', 'negocios'])
    })
  }

  test('não tem dinheiro em tipo quebrado nem data sem fuso', async () => {
    const { rows } = await banco.query(`
      select table_name, column_name, data_type from information_schema.columns
       where table_schema = 'public'
         and data_type in ('real', 'double precision', 'money', 'timestamp without time zone')`)
    assert.deepEqual(rows, [])
    assert.equal((await um(`select data_type from information_schema.columns
      where table_name = 'negocios' and column_name = 'valor_centavos'`)).data_type, 'bigint')
  })
})

describe('criar empresa', () => {
  test('quem cria vira o dono', async () => {
    const quem = await pessoa()
    const id = await como(banco, quem, async (tx) =>
      (await tx.query(`select public.criar_empresa('Oficina do Zé') as id`)).rows[0].id)
    assert.equal(await papelDe(id, quem), 'dono')
    assert.equal((await um('select fuso from public.empresas where id = $1', [id])).fuso, 'America/Sao_Paulo')
  })

  test('só pela função: ninguém insere direto na tabela', async () => {
    recusou(await tentar(banco, await pessoa(), `insert into public.empresas (nome) values ('Atalho')`), '42501')
  })

  test('quem não entrou na conta não cria', async () => {
    recusou(await tentar(banco, 'anon', `select public.criar_empresa('X')`), '42501')
  })

  test('nome vazio é recusado', async () => {
    recusou(await tentar(banco, await pessoa(), `select public.criar_empresa('   ')`), '23514')
  })

  test('fuso que não existe é recusado, na criação e na troca', async () => {
    const quem = await pessoa()
    for (const fuso of ['UTC-3', 'Brasília', 'BRT', '']) {
      recusou(await tentar(banco, quem, 'select public.criar_empresa($1, $2)', ['X', fuso]), '22023', /Fuso desconhecido/)
    }
    const { id, dono } = await novaEmpresa()
    recusou(await tentar(banco, dono, `update public.empresas set fuso = 'GMT-3' where id = $1`, [id]), '22023', /Fuso desconhecido/)
    assert.equal((await tentar(banco, dono, `update public.empresas set fuso = 'America/Manaus' where id = $1`, [id])).afetadas, 1)
  })

  test('gestor e atendente não mexem no cadastro da empresa', async () => {
    const { id, gestor, atendente } = await novaEmpresa()
    for (const quem of [gestor, atendente]) {
      assert.equal((await tentar(banco, quem, `update public.empresas set nome = 'Outra' where id = $1`, [id])).afetadas, 0)
    }
  })
})

describe('papéis', () => {
  const inserir = (quem, empresa, novo, papel) => tentar(banco, quem,
    'insert into public.membros (empresa_id, usuario_id, papel) values ($1, $2, $3)', [empresa, novo, papel])
  const mudar = (quem, empresa, alvo, papel) => tentar(banco, quem,
    'update public.membros set papel = $3 where empresa_id = $1 and usuario_id = $2', [empresa, alvo, papel])
  const tirar = (quem, empresa, alvo) => tentar(banco, quem,
    'delete from public.membros where empresa_id = $1 and usuario_id = $2', [empresa, alvo])

  test('o dono coloca gente em qualquer papel', async () => {
    const { id, dono } = await novaEmpresa()
    for (const papel of ['dono', 'gestor', 'atendente']) {
      assert.equal((await inserir(dono, id, await pessoa(), papel)).afetadas, 1, papel)
    }
  })

  test('o gestor só coloca atendente: não cria dono nem outro gestor', async () => {
    const { id, gestor } = await novaEmpresa()
    assert.equal((await inserir(gestor, id, await pessoa(), 'atendente')).afetadas, 1)
    recusou(await inserir(gestor, id, await pessoa(), 'dono'), '42501')
    recusou(await inserir(gestor, id, await pessoa(), 'gestor'), '42501')
  })

  test('o gestor não muda papel de ninguém, nem o dele', async () => {
    const { id, dono, gestor, atendente } = await novaEmpresa()
    for (const [alvo, papel] of [[gestor, 'dono'], [atendente, 'dono'], [atendente, 'gestor'], [dono, 'atendente']]) {
      assert.equal((await mudar(gestor, id, alvo, papel)).afetadas, 0)
    }
  })

  test('o gestor tira atendente, e não tira dono nem outro gestor', async () => {
    const { id, dono, gestor, atendente } = await novaEmpresa()
    const outroGestor = await pessoa()
    await entrar(id, outroGestor, 'gestor')
    assert.equal((await tirar(gestor, id, atendente)).afetadas, 1)
    assert.equal((await tirar(gestor, id, dono)).afetadas, 0)
    assert.equal((await tirar(gestor, id, outroGestor)).afetadas, 0)
  })

  test('o atendente não mexe em papéis: não coloca, não muda, não tira', async () => {
    const { id, dono, gestor, atendente } = await novaEmpresa()
    recusou(await inserir(atendente, id, await pessoa(), 'atendente'), '42501')
    for (const papel of ['dono', 'gestor']) assert.equal((await mudar(atendente, id, atendente, papel)).afetadas, 0)
    assert.equal((await mudar(atendente, id, dono, 'atendente')).afetadas, 0)
    assert.equal((await tirar(atendente, id, dono)).afetadas, 0)
    assert.equal((await tirar(atendente, id, gestor)).afetadas, 0)
  })

  test('gestor e atendente podem sair sozinhos', async () => {
    const { id, gestor, atendente } = await novaEmpresa()
    assert.equal((await tirar(gestor, id, gestor)).afetadas, 1)
    assert.equal((await tirar(atendente, id, atendente)).afetadas, 1)
  })

  test('papel inventado é recusado', async () => {
    const { id, dono } = await novaEmpresa()
    recusou(await inserir(dono, id, await pessoa(), 'administrador'), '23514')
  })

  test('trocar a pessoa de um vínculo não é um atalho para virar dono', async () => {
    const { id, dono } = await novaEmpresa()
    recusou(await tentar(banco, dono,
      'update public.membros set usuario_id = $2 where empresa_id = $1 and usuario_id = $3', [id, await pessoa(), dono]), '42501')
  })

  test('papel vale na hora: rebaixado perde o acesso sem precisar sair da conta', async () => {
    const { id, dono, gestor } = await novaEmpresa()
    const contato = await novoContato(id)
    const apagar = (quem) => tentar(banco, quem, 'delete from public.contatos where id = $1', [contato])
    assert.equal((await apagar(gestor)).afetadas, 1)
    await como(banco, dono, (tx) => tx.query(
      `update public.membros set papel = 'atendente' where empresa_id = $1 and usuario_id = $2`, [id, gestor]))
    assert.equal((await apagar(gestor)).afetadas, 0)
  })

  describe('o último dono', () => {
    const motivo = /precisa de pelo menos um dono/

    test('não sai e não é rebaixado, nem por ele mesmo nem pelo servidor', async () => {
      const { id, dono } = await novaEmpresa()
      for (const quem of [dono, 'servidor']) {
        recusou(await tirar(quem, id, dono), '23514', motivo)
        recusou(await mudar(quem, id, dono, 'gestor'), '23514', motivo)
      }
      assert.equal(await papelDe(id, dono), 'dono')
    })

    test('com dois donos, um pode sair; os dois de uma vez, não', async () => {
      const { id, dono } = await novaEmpresa()
      const outro = await pessoa()
      await entrar(id, outro, 'dono')
      assert.equal((await tirar(dono, id, dono)).afetadas, 1)
      assert.equal((await mudar(dono, id, outro, 'atendente')).afetadas, 1)
      recusou(await tentar(banco, 'servidor', 'delete from public.membros where empresa_id = $1', [id]), '23514', motivo)
      recusou(await tentar(banco, 'servidor', `update public.membros set papel = 'gestor' where empresa_id = $1`, [id]), '23514', motivo)
    })

    test('não apaga a própria conta deixando a empresa sem dono', async () => {
      const { dono } = await novaEmpresa()
      await assert.rejects(banco.query('delete from auth.users where id = $1', [dono]), motivo)
    })

    test('apagar a empresa inteira continua possível para o servidor, e leva tudo junto', async () => {
      const { id, atendente } = await novaEmpresa()
      const contato = await novoContato(id)
      await banco.query(`insert into public.negocios (empresa_id, contato_id, responsavel_id, titulo) values ($1, $2, $3, 'N')`, [id, contato, atendente])
      await banco.query(`insert into public.fila_de_envio (empresa_id, contato_id, canal, texto, chave_unica) values ($1, $2, 'email', 'Oi', 'a')`, [id, contato])
      const apagadas = await como(banco, 'servidor', async (tx) =>
        (await tx.query('delete from public.empresas where id = $1', [id])).affectedRows)
      assert.equal(apagadas, 1)
      for (const tabela of ['membros', 'contatos', 'negocios', 'fila_de_envio']) {
        assert.equal((await um(`select count(*)::int as n from public.${tabela} where empresa_id = $1`, [id])).n, 0, tabela)
      }
    })
  })

  test('quem sai da equipe não leva o negócio: ele fica, sem responsável', async () => {
    const { id, atendente } = await novaEmpresa()
    const contato = await novoContato(id)
    const negocio = (await um(`insert into public.negocios (empresa_id, contato_id, responsavel_id, titulo) values ($1, $2, $3, 'N') returning id`,
      [id, contato, atendente])).id
    await banco.query('delete from auth.users where id = $1', [atendente])
    assert.deepEqual(await um('select empresa_id, responsavel_id from public.negocios where id = $1', [negocio]),
      { empresa_id: id, responsavel_id: null })
  })
})

describe('uma linha só aponta para gente e contato da mesma empresa', () => {
  test('nem quem é dono das duas empresas mistura os dados', async () => {
    const a = await novaEmpresa()
    const b = await novaEmpresa()
    await entrar(b.id, a.dono, 'dono')
    const contatoDaA = await novoContato(a.id)
    const contatoDaB = await novoContato(b.id)
    const criar = (contato, responsavel) => tentar(banco, a.dono,
      `insert into public.negocios (empresa_id, contato_id, responsavel_id, titulo) values ($1, $2, $3, 'N')`, [a.id, contato, responsavel])
    assert.equal((await criar(contatoDaA, a.atendente)).afetadas, 1)
    recusou(await criar(contatoDaB, a.atendente), '23503')
    recusou(await criar(contatoDaA, b.atendente), '23503')
    recusou(await tentar(banco, a.dono,
      `insert into public.fila_de_envio (empresa_id, contato_id, canal, texto, chave_unica) values ($1, $2, 'email', 'Oi', 'x')`,
      [a.id, contatoDaB]), '23503')
  })

  test('a mesma pessoa pode ser contato de duas empresas, e só uma vez em cada', async () => {
    const a = await novaEmpresa()
    const b = await novaEmpresa()
    await novoContato(a.id, { telefone: '5520900000009' })
    await novoContato(b.id, { telefone: '5520900000009' })
    recusou(await tentar(banco, a.dono,
      `insert into public.contatos (empresa_id, nome, telefone) values ($1, 'De novo', '5520900000009')`, [a.id]), '23505')
    recusou(await tentar(banco, a.dono,
      `insert into public.contatos (empresa_id, nome, telefone) values ($1, 'Formato solto', '(20) 90000-0009')`, [a.id]), '23514')
  })

  test('contato com negócio não some levando a venda junto', async () => {
    const { id, dono } = await novaEmpresa()
    const contato = await novoContato(id)
    await banco.query(`insert into public.negocios (empresa_id, contato_id, titulo) values ($1, $2, 'N')`, [id, contato])
    recusou(await tentar(banco, dono, 'delete from public.contatos where id = $1', [contato]), '23503')
  })
})

describe('dinheiro e data', () => {
  test('valor negativo é recusado', async () => {
    const { id, dono } = await novaEmpresa()
    recusou(await tentar(banco, dono,
      `insert into public.negocios (empresa_id, contato_id, titulo, valor_centavos) values ($1, $2, 'N', -1)`, [id, await novoContato(id)]), '23514')
  })

  test('o banco carimba o fechamento, e o que a tela mandar é ignorado', async () => {
    const { id, dono } = await novaEmpresa()
    const negocio = (await um(`insert into public.negocios (empresa_id, contato_id, titulo) values ($1, $2, 'N') returning id`,
      [id, await novoContato(id)])).id
    const mudar = (sql) => como(banco, dono, async (tx) => (await tx.query(
      `update public.negocios set ${sql} where id = $1 returning situacao, fechado_em, now() as agora`, [negocio])).rows[0])

    const ganho = await mudar(`situacao = 'ganho', fechado_em = '2020-01-01'`)
    assert.equal(ganho.fechado_em.getTime(), ganho.agora.getTime())

    const editado = await mudar(`titulo = 'Outro', fechado_em = '2020-01-01'`)
    assert.equal(editado.fechado_em.getTime(), ganho.fechado_em.getTime(), 'editar o título não muda a data da venda')

    assert.equal((await mudar(`situacao = 'aberto'`)).fechado_em, null)
    const perdido = await mudar(`situacao = 'perdido'`)
    assert.equal(perdido.fechado_em.getTime(), perdido.agora.getTime())
  })

  test('hoje é o dia da empresa, não o do servidor', async () => {
    // Estes dois lugares têm 25 horas de diferença: nunca é o mesmo dia nos dois.
    const kiribati = await novaEmpresa({ fuso: 'Pacific/Kiritimati' })
    const samoa = await novaEmpresa({ fuso: 'Pacific/Pago_Pago' })
    const hoje = async (e) => (await tentar(banco, e.atendente, 'select public.hoje_da_empresa($1)::text as dia', [e.id])).linhas[0].dia
    const noRelogio = (fuso) => new Intl.DateTimeFormat('en-CA', { timeZone: fuso }).format(new Date())
    const antes = [noRelogio('Pacific/Kiritimati'), noRelogio('Pacific/Pago_Pago')]
    const visto = [await hoje(kiribati), await hoje(samoa)]
    const depois = [noRelogio('Pacific/Kiritimati'), noRelogio('Pacific/Pago_Pago')]
    assert.ok([String(antes), String(depois)].includes(String(visto)), `${visto} contra ${antes}`)
    assert.notEqual(visto[0], visto[1])
  })

  test('o dia começa à meia-noite da empresa, com horário de verão e tudo', async () => {
    const inicio = async (e, dia) =>
      (await tentar(banco, e.dono, 'select public.inicio_do_dia($1, $2) as i', [e.id, dia])).linhas[0].i.toISOString()
    const saoPaulo = await novaEmpresa()
    assert.equal(await inicio(saoPaulo, '2026-12-01'), '2026-12-01T03:00:00.000Z')
    const novaYork = await novaEmpresa({ fuso: 'America/New_York' })
    assert.equal(await inicio(novaYork, '2026-01-15'), '2026-01-15T05:00:00.000Z')
    assert.equal(await inicio(novaYork, '2026-07-15'), '2026-07-15T04:00:00.000Z')
  })

  test('quem é de fora não descobre nem o dia da empresa', async () => {
    const { id } = await novaEmpresa()
    const intruso = (await novaEmpresa()).dono
    assert.equal((await tentar(banco, intruso, 'select public.hoje_da_empresa($1) as d', [id])).linhas[0].d, null)
    recusou(await tentar(banco, 'anon', 'select public.hoje_da_empresa($1)', [id]), '42501')
  })
})

describe('aviso recebido de outro sistema', () => {
  const registrar = (empresa, idExterno, origem = 'whatsapp') => como(banco, 'servidor', async (tx) =>
    (await tx.query(`select public.registrar_evento($1, $2, $3, '{"a": 1}') as novo`, [empresa, origem, idExterno])).rows[0].novo)
  const pegar = (limite = 50) => como(banco, 'servidor', async (tx) =>
    (await tx.query('select * from public.pegar_eventos($1)', [limite])).rows)
  const concluir = (id, erro = null) => como(banco, 'servidor', (tx) => tx.query('select public.concluir_evento($1, $2)', [id, erro]))
  const esvaziar = () => banco.query('delete from public.eventos_recebidos')

  test('o mesmo aviso duas vezes conta uma vez', async () => {
    const { id } = await novaEmpresa()
    assert.equal(await registrar(id, 'aviso-1'), true)
    assert.equal(await registrar(id, 'aviso-1'), false)
    assert.equal((await um('select count(*)::int as n from public.eventos_recebidos where empresa_id = $1', [id])).n, 1)
  })

  test('o mesmo número em outra empresa ou em outro sistema é outro aviso', async () => {
    const a = await novaEmpresa()
    const b = await novaEmpresa()
    assert.equal(await registrar(a.id, 'aviso-2'), true)
    assert.equal(await registrar(b.id, 'aviso-2'), true)
    assert.equal(await registrar(a.id, 'aviso-2', 'pagamento'), true)
  })

  test('recebido não é resolvido: quem falhou no meio volta, quem terminou não', async () => {
    await esvaziar()
    const { id } = await novaEmpresa()
    await registrar(id, 'vai-dar-certo')
    await registrar(id, 'vai-falhar')
    const lote = await pegar()
    assert.equal(lote.length, 2)
    assert.deepEqual(await pegar(), [], 'quem já foi pego não sai de novo na mesma hora')

    const [certo, falho] = ['vai-dar-certo', 'vai-falhar'].map((x) => lote.find((e) => e.id_externo === x))
    await concluir(certo.id)
    await concluir(falho.id, 'o outro lado estava fora do ar')
    await banco.query(`update public.eventos_recebidos set pego_em = now() - interval '6 minutes'`)

    const segunda = await pegar()
    assert.deepEqual(segunda.map((e) => e.id_externo), ['vai-falhar'])
    assert.equal(segunda[0].tentativas, 2)
    assert.equal(segunda[0].ultimo_erro, 'o outro lado estava fora do ar')
  })

  test('o que falhou volta depois de 5 minutos, e não na batida seguinte', async () => {
    await esvaziar()
    const { id } = await novaEmpresa()
    await registrar(id, 'vai-falhar')
    const [aviso] = await pegar()
    await concluir(aviso.id, 'o outro lado estava fora do ar')
    const passaram = (tempo) => banco.query('update public.eventos_recebidos set pego_em = now() - $1::interval', [tempo])

    assert.deepEqual(await pegar(), [], 'na mesma hora')
    await passaram('4 minutes 50 seconds')
    assert.deepEqual(await pegar(), [], 'antes dos 5 minutos')
    await passaram('5 minutes 10 seconds')
    assert.deepEqual((await pegar()).map((e) => e.id), [aviso.id], 'depois dos 5 minutos')
  })

  test('aviso que sempre falha para de voltar e fica à vista', async () => {
    await esvaziar()
    const { id, dono } = await novaEmpresa()
    await registrar(id, 'veneno')
    for (let i = 0; i < 12; i++) {
      await pegar()
      await banco.query(`update public.eventos_recebidos set pego_em = now() - interval '6 minutes'`)
    }
    const visto = (await tentar(banco, dono, 'select tentativas, resolvido_em from public.eventos_recebidos where empresa_id = $1', [id])).linhas
    assert.deepEqual(visto, [{ tentativas: 8, resolvido_em: null }])
  })

  test('só o servidor registra, pega e conclui', async () => {
    const { id, dono } = await novaEmpresa()
    for (const quem of [dono, 'anon']) {
      recusou(await tentar(banco, quem, `select public.registrar_evento($1, 'whatsapp', 'x', '{}')`, [id]), '42501')
      recusou(await tentar(banco, quem, 'select * from public.pegar_eventos(1)'), '42501')
      recusou(await tentar(banco, quem, 'select public.concluir_evento($1)', [id]), '42501')
    }
  })
})

describe('fila de envio', () => {
  let empresa
  let contato
  before(async () => {
    empresa = await novaEmpresa()
  })
  const limpar = async () => {
    await banco.query('delete from public.fila_de_envio')
    contato = await novoContato(empresa.id)
  }
  const enfileirar = async (chave, extra = {}) => (await um(
    `insert into public.fila_de_envio (empresa_id, contato_id, canal, texto, chave_unica, proxima_tentativa_em)
     values ($1, $2, $3, 'Oi!', $4, coalesce($5::timestamptz, now())) returning id`,
    [empresa.id, extra.contato ?? contato, extra.canal ?? 'whatsapp', chave, extra.quando ?? null])).id
  const pegar = (limite = 20) => como(banco, 'servidor', async (tx) =>
    (await tx.query('select * from public.pegar_lote_de_envio($1)', [limite])).rows)
  const anotar = (id, resultado, { noProvedor = null, erro = null, quando = null } = {}) => como(banco, 'servidor', async (tx) =>
    (await tx.query('select public.registrar_resultado_do_envio($1, $2, $3, $4, $5) as valeu', [id, resultado, noProvedor, erro, quando])).rows[0].valeu)
  const ver = (id) => um('select * from public.fila_de_envio where id = $1', [id])

  test('a mesma mensagem não entra duas vezes', async () => {
    await limpar()
    const sql = `insert into public.fila_de_envio (empresa_id, contato_id, canal, texto, chave_unica) values ($1, $2, 'whatsapp', 'Oi!', 'lembrete:1')`
    await como(banco, empresa.atendente, (tx) => tx.query(sql, [empresa.id, contato]))
    recusou(await tentar(banco, empresa.atendente, sql, [empresa.id, contato]), '23505')
    const outra = await novaEmpresa()
    assert.equal((await tentar(banco, outra.dono, sql, [outra.id, await novoContato(outra.id)])).afetadas, 1, 'a chave é por empresa')
  })

  test('a tela pede o envio, mas não escreve o andamento dele', async () => {
    await limpar()
    for (const [coluna, valor] of [['estado', `'enviado'`], ['tentativas', '99'], ['enviado_em', 'now()']]) {
      recusou(await tentar(banco, empresa.dono,
        `insert into public.fila_de_envio (empresa_id, contato_id, canal, texto, chave_unica, ${coluna}) values ($1, $2, 'email', 'Oi', 'y', ${valor})`,
        [empresa.id, contato]), '42501')
    }
  })

  test('só o servidor retira o lote e anota o resultado', async () => {
    await limpar()
    const id = await enfileirar('a')
    for (const quem of [empresa.dono, 'anon']) {
      recusou(await tentar(banco, quem, 'select * from public.pegar_lote_de_envio(1)'), '42501')
      recusou(await tentar(banco, quem, `select public.registrar_resultado_do_envio($1, 'enviado')`, [id]), '42501')
    }
  })

  test('quem saiu no lote não sai de novo, e a hora marcada é respeitada', async () => {
    await limpar()
    await enfileirar('agora')
    await enfileirar('amanha', { quando: new Date(Date.now() + 86_400_000) })
    const lote = await pegar()
    assert.deepEqual(lote.map((e) => [e.chave_unica, e.estado, e.tentativas]), [['agora', 'enviando', 1]])
    assert.deepEqual(await pegar(), [])
  })

  test('o lote respeita o limite pedido', async () => {
    await limpar()
    for (let i = 0; i < 5; i++) await enfileirar(`n${i}`)
    assert.equal((await pegar(2)).length, 2)
    assert.equal((await pegar(0)).length, 1, 'limite sem sentido vira 1, nunca a fila inteira')
  })

  test('a fila cheia de uma empresa não segura a mensagem da outra', async () => {
    await limpar()
    // Hora de 1970 é o truque de quem quer passar na frente: só vale dentro da própria empresa.
    for (let i = 0; i < 6; i++) await enfileirar(`cheia-${i}`, { quando: new Date(i * 1000) })
    const outra = await novaEmpresa()
    const contatoDaOutra = await novoContato(outra.id)
    for (const chave of ['unica-1', 'unica-2']) {
      await banco.query(`insert into public.fila_de_envio (empresa_id, contato_id, canal, texto, chave_unica, proxima_tentativa_em)
        values ($1, $2, 'whatsapp', 'Oi!', $3, now() - interval '1 minute')`, [outra.id, contatoDaOutra, chave])
    }
    assert.deepEqual((await pegar(4)).map((e) => e.chave_unica), ['cheia-0', 'unica-1', 'cheia-1', 'unica-2'])
    assert.deepEqual((await pegar(4)).map((e) => e.chave_unica), ['cheia-2', 'cheia-3', 'cheia-4', 'cheia-5'])
  })

  test('gravadas de uma vez só, as mensagens saem na ordem em que foram escritas', async () => {
    await limpar()
    const outra = await novaEmpresa()
    const contatoDaOutra = await novoContato(outra.id)
    // Num insert só, as horas são iguais. Desempatar pelo id, que é sorteado, manda "segue o link" antes do "oi".
    // Aqui os ids estão ao contrário de propósito: quem desempatar por eles erra sempre, e não por sorte.
    const escritas = ['a0', 'b0', 'a1', 'b1', 'a2', 'b2', 'a3', 'b3']
    await banco.query(`
      insert into public.fila_de_envio (id, empresa_id, contato_id, canal, texto, chave_unica)
      select ('00000000-0000-4000-8000-' || lpad((99 - m.n)::text, 12, '0'))::uuid, e.id, e.contato, 'whatsapp', 'Oi!', m.chave
        from unnest($1::text[]) with ordinality as m (chave, n)
        join (values ('a', $2::uuid, $3::uuid), ('b', $4::uuid, $5::uuid)) as e (letra, id, contato) on e.letra = left(m.chave, 1)
       order by m.n`, [escritas, empresa.id, contato, outra.id, contatoDaOutra])
    assert.equal((await um('select count(distinct proxima_tentativa_em)::int as n from public.fila_de_envio')).n, 1)
    assert.deepEqual([...await pegar(3), ...await pegar(5)].map((e) => e.chave_unica), escritas)
  })

  test('enviado, com o número que o provedor deu', async () => {
    await limpar()
    const id = await enfileirar('a')
    await pegar()
    assert.equal(await anotar(id, 'enviado', { noProvedor: 'wamid.1' }), true)
    const linha = await ver(id)
    assert.equal(linha.estado, 'enviado')
    assert.equal(linha.id_no_provedor, 'wamid.1')
    assert.ok(linha.enviado_em instanceof Date)
    assert.equal(await anotar(id, 'falhou', { erro: 'aviso atrasado' }), false, 'o que terminou não muda mais')
    assert.equal((await ver(id)).estado, 'enviado')
  })

  test('tentar de novo volta para a fila só na hora combinada', async () => {
    await limpar()
    const id = await enfileirar('a')
    await pegar()
    recusou(await tentar(banco, 'servidor', `select public.registrar_resultado_do_envio($1, 'tentar_de_novo')`, [id]), '22023', /quando/)
    const quando = new Date(Date.now() + 60_000)
    assert.equal(await anotar(id, 'tentar_de_novo', { erro: 'fora do ar', quando }), true)
    const linha = await ver(id)
    assert.equal(linha.estado, 'na_fila')
    assert.equal(linha.proxima_tentativa_em.getTime(), quando.getTime())
    assert.deepEqual(await pegar(), [])
    await banco.query(`update public.fila_de_envio set proxima_tentativa_em = now()`)
    assert.equal((await pegar())[0].tentativas, 2)
  })

  test('quem pegou e sumiu vira incerto, e incerto nunca volta sozinho', async () => {
    await limpar()
    const id = await enfileirar('a')
    await pegar()
    await banco.query(`update public.fila_de_envio set pego_em = now() - interval '11 minutes'`)
    assert.deepEqual(await pegar(), [])
    assert.equal((await ver(id)).estado, 'incerto')
    recusou(await tentar(banco, 'servidor',
      `select public.registrar_resultado_do_envio($1, 'tentar_de_novo', null, null, now())`, [id]), '22023', /incerto/)
    assert.equal(await anotar(id, 'enviado', { noProvedor: 'wamid.2' }), true, 'a confirmação que chega depois resolve o incerto')
  })

  test('a prova de que saiu tira da fila a mensagem que ia sair de novo', async () => {
    await limpar()
    const id = await enfileirar('a')
    assert.equal(await anotar(id, 'enviado'), false, 'quem nunca foi pego não pode ter saído')
    await pegar()
    await anotar(id, 'tentar_de_novo', { erro: 'o outro lado respondeu 500', quando: new Date() })
    assert.equal(await anotar(id, 'falhou', { erro: 'aviso atrasado' }), false, 'só a prova de que saiu interrompe a volta')
    assert.equal(await anotar(id, 'enviado', { noProvedor: 'wamid.3' }), true)
    assert.deepEqual(await pegar(), [], 'não sai uma segunda vez')
    const linha = await ver(id)
    assert.deepEqual([linha.estado, linha.id_no_provedor], ['enviado', 'wamid.3'])
  })

  test('o que tentativas.ts decide é exatamente o que o banco aceita', async () => {
    const casos = {
      enviado: { tipo: 'http', status: 200 },
      na_fila: { tipo: 'http', status: 503 },
      falhou: { tipo: 'http', status: 400 },
      incerto: { tipo: 'sem-resposta' },
    }
    for (const [estado, resposta] of Object.entries(casos)) {
      await limpar()
      const id = await enfileirar('a')
      const [envio] = await pegar()
      const d = decidirTentativa({ resposta, tentativa: envio.tentativas, agora: new Date(), sorteio: 0.5 })
      assert.equal(await anotar(id, d.resultado, { erro: d.motivo, quando: d.quando }), true, estado)
      assert.equal((await ver(id)).estado, estado)
    }
  })

  test('resultado inventado é recusado', async () => {
    await limpar()
    const id = await enfileirar('a')
    await pegar()
    recusou(await tentar(banco, 'servidor', `select public.registrar_resultado_do_envio($1, 'ok')`, [id]), '22023')
  })

  test('quem pediu para parar não recebe por canal nenhum, mesmo já estando na fila', async () => {
    await limpar()
    const outro = await novoContato(empresa.id)
    const ids = [await enfileirar('zap'), await enfileirar('mail', { canal: 'email' })]
    const deOutro = await enfileirar('segue', { contato: outro })
    await como(banco, empresa.atendente, (tx) => tx.query('update public.contatos set nao_enviar_desde = now() where id = $1', [contato]))
    assert.deepEqual((await pegar()).map((e) => e.id), [deOutro])
    for (const id of ids) assert.equal((await ver(id)).estado, 'cancelado')
  })
})
