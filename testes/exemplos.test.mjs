// O que está escrito nas referências funciona? Cada exemplo sai do documento e roda de verdade.
import test, { after, describe } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash, createHmac } from 'node:crypto'
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import {
  como, conferirCatalogo, criarBanco, lerMigrations, semear, tentar, EXCECOES,
} from '../saas-multitenant-do-zero/modelos/banco-de-teste.mjs'

const RAIZ = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const SKILL = path.join(RAIZ, 'saas-multitenant-do-zero')
const MODELOS = path.join(SKILL, 'modelos')
const lerReferencia = (nome) => readFileSync(path.join(SKILL, 'referencias', nome), 'utf8').replaceAll('\r\n', '\n')
const blocos = (texto, lingua) => [...texto.matchAll(new RegExp(`^\`\`\`${lingua}\\n([\\s\\S]*?)^\`\`\`$`, 'gm'))].map((m) => m[1])
const sqlDe = (nome) => ({ nome, sql: blocos(lerReferencia(nome), 'sql').join('\n') })

const temporarias = []
after(() => temporarias.forEach((p) => rmSync(p, { recursive: true, force: true })))
const pastaNova = () => {
  const pasta = mkdtempSync(path.join(tmpdir(), 'exemplos-'))
  temporarias.push(pasta)
  return pasta
}

describe('SQL das referências', () => {
  const COM_SQL = [
    'antes-de-publicar.md', 'convidar-para-a-equipe.md', 'dinheiro-data-e-fuso.md', 'integracoes-e-whatsapp.md', 'isolamento-entre-empresas.md',
  ]
  // O que as referências mandam declarar no projeto da pessoa.
  const DECLARADAS = { tabelasSemEmpresa: ['planos'], funcoesComPoder: ['aceitar_convite', 'equipe_da_empresa'] }

  for (const nome of COM_SQL) {
    test(`${nome}: roda em cima da fundação, e o catálogo e o conferidor aprovam`, async (t) => {
      const exemplo = sqlDe(nome)
      assert.ok(exemplo.sql, 'a referência não tem SQL')
      const banco = await criarBanco({ migrations: [...lerMigrations(), exemplo] })
      const cadaUma = (fazer) => Object.entries(DECLARADAS).forEach(([lista, nomes]) => nomes.forEach((n) => fazer(EXCECOES[lista], n)))
      cadaUma((lista, n) => { lista[n] = 'a referência manda declarar' })
      t.after(() => { cadaUma((lista, n) => { delete lista[n] }); return banco.close() })
      // A tabela da receita só entra em PODE no projeto da pessoa. É a única falta aceita aqui.
      assert.deepEqual((await conferirCatalogo(banco)).filter((p) => !/tabela nova sem linha em PODE/.test(p)), [])

      const pasta = pastaNova()
      copyFileSync(path.join(MODELOS, 'fundacao.sql'), path.join(pasta, '1_fundacao.sql'))
      writeFileSync(path.join(pasta, '2_exemplo.sql'), exemplo.sql)
      writeFileSync(path.join(pasta, 'isolamento.test.mjs'), '')
      const r = spawnSync(process.execPath, [path.join(SKILL, 'scripts', 'conferir.mjs'), pasta], { encoding: 'utf8' })
      assert.match(r.stdout, /0 erros e 0 avisos em 3 arquivos/, r.stdout)
    })
  }

  test('nenhuma referência com SQL ficou fora da lista de cima', () => {
    assert.deepEqual(readdirSync(path.join(SKILL, 'referencias')).filter((nome) => sqlDe(nome).sql).sort(), COM_SQL)
  })

  // Um projeto de verdade, com a fundação, a migration do exemplo e o teste de isolamento copiado.
  const montarProjeto = (migration, outrosTestes = {}) => {
    const projeto = pastaNova()
    mkdirSync(path.join(projeto, 'supabase', 'migrations'), { recursive: true })
    mkdirSync(path.join(projeto, 'testes'))
    symlinkSync(path.join(RAIZ, 'node_modules'), path.join(projeto, 'node_modules'), 'junction')
    copyFileSync(path.join(MODELOS, 'fundacao.sql'), path.join(projeto, 'supabase', 'migrations', '20260101000000_fundacao.sql'))
    writeFileSync(path.join(projeto, 'supabase', 'migrations', '20260102000000_nova.sql'), migration)
    copyFileSync(path.join(MODELOS, 'isolamento.teste.mjs'), path.join(projeto, 'testes', 'isolamento.test.mjs'))
    for (const [nome, conteudo] of Object.entries(outrosTestes)) writeFileSync(path.join(projeto, 'testes', nome), conteudo)
    return (maquina, ...arquivos) => {
      writeFileSync(path.join(projeto, 'testes', 'banco-de-teste.mjs'), maquina)
      const { NODE_TEST_CONTEXT, ...ambiente } = process.env
      const r = spawnSync(process.execPath, ['--test', ...arquivos], { cwd: projeto, encoding: 'utf8', env: ambiente })
      return { saida: r.status, texto: r.stdout + r.stderr }
    }
  }
  const maquina = readFileSync(path.join(MODELOS, 'banco-de-teste.mjs'), 'utf8').replaceAll('\r\n', '\n')
  const LUGAR_EM_SEMEAR = /^ *\/\/ Tabela nova\? Acrescente aqui.*$/m

  test('a receita de tabela nova, seguida ao pé da letra num projeto, passa no teste de isolamento', () => {
    const receita = /^## Receita[\s\S]*?(?=^## )/m.exec(lerReferencia('isolamento-entre-empresas.md'))[0]
    const rodar = montarProjeto(blocos(receita, 'sql').join('\n'))
    const [linhaDoPode, linhaDoSemear] = blocos(receita, 'js')

    const antes = rodar(maquina)
    assert.equal(antes.saida, 1, 'sem as duas edições o teste tem de reprovar')
    assert.match(antes.texto, /tabela nova sem linha em PODE/)

    const fimDoPode = maquina.indexOf('\n}\n', maquina.indexOf('export const PODE'))
    const comPode = `${maquina.slice(0, fimDoPode)}\n${linhaDoPode.trimEnd()}${maquina.slice(fimDoPode)}`
    const completa = comPode.replace(LUGAR_EM_SEMEAR, () => linhaDoSemear)
    assert.notEqual(completa, comPode, 'não achei o lugar marcado em semear()')
    const depois = rodar(completa)
    assert.equal(depois.saida, 0, depois.texto)
  })

  // As três edições que a referência do convite manda fazer em banco-de-teste.mjs.
  const [linhasDoPode, linhasDasExcecoes, linhaDoSemear, testeDoConvite] = blocos(lerReferencia('convidar-para-a-equipe.md'), 'js')
  const sqlDoConvite = sqlDe('convidar-para-a-equipe.md').sql
  const maquinaComConvite = () => {
    const editar = (texto, de, para) => {
      const novo = texto.replace(de, () => para)
      assert.notEqual(novo, texto, `não achei ${de}`)
      return novo
    }
    let completa = editar(maquina, /^  membros: .*$/m, linhasDoPode.trimEnd())
    completa = editar(completa, /^ {4}criar_empresa: .*$/m, `${/^ {4}criar_empresa: .*$/m.exec(maquina)[0]}\n${linhasDasExcecoes.trimEnd()}`)
    return editar(completa, LUGAR_EM_SEMEAR, linhaDoSemear)
  }

  test('o convite, seguido ao pé da letra num projeto, passa no teste de isolamento e no dele', () => {
    const rodar = montarProjeto(sqlDoConvite, { 'convite.test.mjs': testeDoConvite })

    const antes = rodar(maquina)
    assert.equal(antes.saida, 1, 'sem as três edições o teste tem de reprovar')
    for (const falta of [/convites: tabela nova sem linha em PODE/, /aceitar_convite: passa por cima da RLS/, /equipe_da_empresa: passa por cima da RLS/]) {
      assert.match(antes.texto, falta)
    }

    const depois = rodar(maquinaComConvite())
    assert.equal(depois.saida, 0, depois.texto)
    assert.match(depois.texto, /pass 21\b/, 'os 18 da fundação, 2 da tabela nova e o do convite')
  })

  // A pessoa copia o teste do convite e depois muda o SQL. Se ele não percebe o estrago, ele só dá sossego.
  describe('o teste do convite que a pessoa copia percebe', () => {
    const ESTRAGOS = {
      'o gestor que convida um dono': [`empresa_id in (select privado.empresas_onde_sou('dono'))\n    or (papel = 'atendente' and empresa_id in (select privado.empresas_onde_sou('gestor')))\n  );\ncreate policy convites_apagar`,
        `empresa_id in (select privado.empresas_onde_sou('dono', 'gestor'))\n  );\ncreate policy convites_apagar`],
      'o e-mail que ninguém confirmou': [' and u.email_confirmed_at is not null', ''],
      'o convite vencido': [' or convite.vence_em <= now()', ''],
      'o convite usado duas vezes': [' or convite.aceito_em is not null', ''],
      'o código na mão de outra conta': ['convite.email <> email_da_conta', 'false'],
      'o convite de quem já não pode convidar': [/ or not exists \([\s\S]*?\n     \) then/, ' then'],
      'o outro convite da mesma pessoa': ['where c.empresa_id = convite.empresa_id and c.email = convite.email and c.aceito_em is null', 'where c.id = convite.id'],
      'a lista da equipe aberta para outra empresa': ['where minha = p_empresa', 'where true'],
    }
    for (const [estrago, [de, para]] of Object.entries(ESTRAGOS)) {
      test(estrago, () => {
        const estragado = sqlDoConvite.replace(de, () => para)
        assert.notEqual(estragado, sqlDoConvite, 'não achei o trecho para estragar')
        const r = montarProjeto(estragado, { 'convite.test.mjs': testeDoConvite })(maquinaComConvite(), 'testes/convite.test.mjs')
        assert.equal(r.saida, 1, 'o SQL está estragado e o teste passou')
        assert.match(r.texto, /AssertionError/, r.texto)
      })
    }
  })

  describe('convite', () => {
    const montar = async (t) => {
      const banco = await criarBanco({ migrations: [...lerMigrations(), sqlDe('convidar-para-a-equipe.md')] })
      t.after(() => banco.close())
      const cena = await semear(banco)
      const convidar = async (quem, email, papel = 'atendente', empresa = cena.B) => como(banco, quem, async (tx) =>
        (await tx.query('select public.convidar($1, $2, $3) as codigo', [empresa.id, email, papel])).rows[0].codigo)
      const tentarConvidar = (quem, papel, email = 'alguem@exemplo.test') =>
        tentar(banco, quem, 'select public.convidar($1, $2, $3)', [cena.B.id, email, papel])
      const aceitar = (quem, codigo) => tentar(banco, quem, 'select public.aceitar_convite($1) as empresa', [codigo])
      const aceitarDeVez = (quem, codigo) => como(banco, quem, (tx) => tx.query('select public.aceitar_convite($1)', [codigo]))
      const papelDe = async (quem, empresa = cena.B) => (await banco.query(
        'select papel from public.membros where empresa_id = $1 and usuario_id = $2', [empresa.id, quem])).rows[0]?.papel
      return { banco, ...cena, convidar, tentarConvidar, aceitar, aceitarDeVez, papelDe }
    }
    const CONVIDADA = 'sem-empresa@exemplo.test'

    test('quem convida: o dono, qualquer papel; o gestor, só atendente; o resto, ninguém', async (t) => {
      const { banco, A, B, semEmpresa, convidar, tentarConvidar } = await montar(t)
      for (const papel of ['dono', 'gestor', 'atendente']) assert.equal((await tentarConvidar(B.dono, papel)).erro, undefined, papel)
      assert.equal((await tentarConvidar(B.gestor, 'atendente')).erro, undefined)
      for (const papel of ['dono', 'gestor']) assert.equal((await tentarConvidar(B.gestor, papel)).codigo, '42501', papel)
      for (const quem of [B.atendente, A.dono, semEmpresa, 'anon']) assert.equal((await tentarConvidar(quem, 'atendente')).codigo, '42501')
      assert.equal((await tentarConvidar(B.dono, 'atendente', 'sem arroba')).codigo, '23514')

      // Desfazer segue a mesma regra: cada um apaga o convite que poderia ter feito.
      for (const papel of ['dono', 'gestor', 'atendente']) await convidar(B.dono, CONVIDADA, papel)
      const apagar = async (quem) => (await tentar(banco, quem, 'delete from public.convites')).afetadas
      assert.deepEqual([await apagar(B.dono), await apagar(B.gestor), await apagar(B.atendente), await apagar(A.dono)], [3, 1, 0, 0])
    })

    test('o código aparece uma vez, e o banco guarda só o resumo dele', async (t) => {
      const { banco, B, convidar } = await montar(t)
      const [um, outro] = [await convidar(B.dono, ` ${CONVIDADA.toUpperCase()} `), await convidar(B.dono, CONVIDADA)]
      assert.match(um, /^[0-9a-f]{64}$/)
      assert.notEqual(um, outro)
      const { rows } = await banco.query('select * from public.convites order by criado_em')
      assert.ok(!JSON.stringify(rows).includes(um), 'o código não fica no banco')
      assert.equal(rows[0].codigo_sha256, createHash('sha256').update(um).digest('hex'))
      assert.equal(rows[0].email, CONVIDADA)
      assert.equal(rows[0].convidado_por, B.dono)
      const dias = (rows[0].vence_em - rows[0].criado_em) / 86_400_000
      assert.ok(dias > 6.9 && dias < 7.1, `vence em ${dias} dias`)
    })

    test('ninguém mexe num convite que já existe, nem escolhe a validade de um novo ou quem convidou', async (t) => {
      const { banco, A, B, convidar } = await montar(t)
      await convidar(B.dono, CONVIDADA)
      for (const quem of [B.dono, B.gestor, B.atendente, A.dono]) {
        for (const mudanca of [`papel = 'dono'`, `email = 'atendente-b@exemplo.test'`, `codigo_sha256 = 'x'`, `vence_em = 'infinity'`, 'aceito_em = null', 'convidado_por = auth.uid()']) {
          assert.equal((await tentar(banco, quem, `update public.convites set ${mudanca}`)).codigo, '42501', mudanca)
        }
      }
      for (const [coluna, valor] of [['vence_em', `'infinity'`], ['aceito_em', 'now()'], ['convidado_por', `'${B.dono}'`]]) {
        const r = await tentar(banco, B.dono, `insert into public.convites (empresa_id, email, papel, codigo_sha256, ${coluna})
          values ($1, 'x@exemplo.test', 'atendente', 'x', ${valor})`, [B.id])
        assert.equal(r.codigo, '42501', coluna)
      }
      assert.deepEqual((await tentar(banco, B.atendente, 'select * from public.convites')).linhas, [])
    })

    test('entra quem foi convidado, com o papel do convite, uma vez só', async (t) => {
      const { banco, B, semEmpresa, convidar, aceitar, aceitarDeVez, papelDe } = await montar(t)
      const codigo = await convidar(B.dono, CONVIDADA, 'gestor')
      assert.equal(await papelDe(semEmpresa), undefined, 'convidar não põe ninguém para dentro')
      assert.deepEqual((await aceitar(semEmpresa, codigo)).linhas, [{ empresa: B.id }])
      await aceitarDeVez(semEmpresa, codigo)
      assert.equal(await papelDe(semEmpresa), 'gestor')
      assert.equal((await aceitar(semEmpresa, codigo)).codigo, '42501', 'usado duas vezes')
      await banco.query('delete from public.membros where usuario_id = $1', [semEmpresa])
      assert.equal((await aceitar(semEmpresa, codigo)).codigo, '42501', 'saiu da equipe e tentou voltar com o mesmo')
    })

    test('não entra: outra conta, sem conta, código errado, vencido, ou e-mail que ninguém confirmou', async (t) => {
      const { banco, A, B, semEmpresa, convidar, aceitar } = await montar(t)
      const codigo = await convidar(B.dono, CONVIDADA, 'dono')
      for (const quem of [A.dono, B.atendente, 'anon']) assert.equal((await aceitar(quem, codigo)).codigo, '42501')
      for (const errado of ['', null, codigo.slice(1), `${codigo} `, codigo.toUpperCase(), createHash('sha256').update(codigo).digest('hex')]) {
        assert.equal((await aceitar(semEmpresa, errado)).codigo, '42501', String(errado))
      }
      await banco.query('update auth.users set email_confirmed_at = null where id = $1', [semEmpresa])
      assert.equal((await aceitar(semEmpresa, codigo)).codigo, '42501', 'e-mail não confirmado')
      await banco.query('update auth.users set email_confirmed_at = now() where id = $1', [semEmpresa])
      assert.equal((await aceitar(semEmpresa, codigo)).erro, undefined, 'confirmado, entra')
      await banco.query(`update public.convites set vence_em = now() - interval '1 second' where email = $1`, [CONVIDADA])
      assert.equal((await aceitar(semEmpresa, codigo)).codigo, '42501', 'vencido')
    })

    // Sem isto, o sócio que saiu volta como dono pelo convite que deixou pronto para uma segunda conta.
    test('o convite só vale enquanto quem convidou ainda pode dar aquele papel', async (t) => {
      const { banco, A, B, donoDasDuas, semEmpresa, convidar, aceitar } = await montar(t)
      const deDono = await convidar(donoDasDuas, CONVIDADA, 'dono')
      const deGestor = await convidar(donoDasDuas, CONVIDADA, 'gestor')
      const deAtendente = await convidar(donoDasDuas, CONVIDADA, 'atendente')
      const passa = async () => (await Promise.all([deDono, deGestor, deAtendente].map((c) => aceitar(semEmpresa, c)))).map((r) => r.erro === undefined)
      assert.deepEqual(await passa(), [true, true, true], 'quem convidou é dono')

      const mudar = (sql) => como(banco, B.dono, (tx) => tx.query(sql, [B.id, donoDasDuas]))
      await mudar(`update public.membros set papel = 'gestor' where empresa_id = $1 and usuario_id = $2`)
      assert.deepEqual(await passa(), [false, false, true], 'virou gestor: só atendente')
      await mudar(`update public.membros set papel = 'atendente' where empresa_id = $1 and usuario_id = $2`)
      assert.deepEqual(await passa(), [false, false, false], 'virou atendente: nenhum')
      await mudar('delete from public.membros where empresa_id = $1 and usuario_id = $2')
      assert.deepEqual(await passa(), [false, false, false], 'saiu, e continuar dono de outra empresa não conta')
      assert.equal((await banco.query('select papel from public.membros where empresa_id = $1 and usuario_id = $2', [A.id, donoDasDuas])).rows[0].papel, 'dono')
      assert.equal((await aceitar(semEmpresa, deDono)).codigo, '42501')
    })

    test('aceitar um fecha os outros da mesma empresa, e não muda o papel de quem já está dentro', async (t) => {
      const { A, B, semEmpresa, convidar, aceitar, aceitarDeVez, papelDe } = await montar(t)
      const [primeiro, repetido] = [await convidar(B.dono, CONVIDADA, 'atendente'), await convidar(B.dono, CONVIDADA, 'gestor')]
      const daOutra = await convidar(A.dono, CONVIDADA, 'atendente', A)
      await aceitarDeVez(semEmpresa, primeiro)
      assert.equal((await aceitar(semEmpresa, repetido)).codigo, '42501', 'o esquecido não vira chave reserva')
      await aceitarDeVez(semEmpresa, daOutra)
      assert.deepEqual([await papelDe(semEmpresa, B), await papelDe(semEmpresa, A)], ['atendente', 'atendente'])

      await aceitarDeVez(B.gestor, await convidar(B.dono, 'gestor-b@exemplo.test', 'atendente'))
      assert.equal(await papelDe(B.gestor), 'gestor')
    })

    test('a porta antiga fechou: nem o dono põe alguém direto, e criar empresa continua funcionando', async (t) => {
      const { banco, B, semEmpresa, papelDe } = await montar(t)
      const r = await tentar(banco, B.dono, `insert into public.membros (empresa_id, usuario_id, papel) values ($1, $2, 'atendente')`, [B.id, semEmpresa])
      assert.equal(r.codigo, '42501')
      const id = await como(banco, semEmpresa, async (tx) => (await tx.query(`select public.criar_empresa('Nova') as id`)).rows[0].id)
      assert.equal(await papelDe(semEmpresa, { id }), 'dono')
    })

    test('a lista da equipe traz o e-mail só para quem administra aquela empresa', async (t) => {
      const { banco, A, B, donoDasDuas, semEmpresa } = await montar(t)
      const listar = (quem, empresa) => tentar(banco, quem, 'select * from public.equipe_da_empresa($1)', [empresa])
      for (const quem of [B.dono, B.gestor, donoDasDuas]) {
        assert.deepEqual((await listar(quem, B.id)).linhas.map((p) => [p.email, p.papel]).sort(), [
          ['atendente-B@exemplo.test', 'atendente'], ['dono-B@exemplo.test', 'dono'], ['dono-das-duas@exemplo.test', 'dono'], ['gestor-B@exemplo.test', 'gestor'],
        ])
      }
      for (const quem of [A.dono, A.gestor, B.atendente, semEmpresa, 'anon']) assert.equal((await listar(quem, B.id)).codigo, '42501')
      assert.equal((await listar(A.dono, null)).codigo, '42501', 'id vazio não é passe livre')
    })
  })

  test('agenda: o banco recusa o horário repetido, e a recusa não conta nada de outra empresa', async (t) => {
    const banco = await criarBanco({ migrations: [...lerMigrations(), sqlDe('isolamento-entre-empresas.md')] })
    t.after(() => banco.close())
    const { A, B } = await semear(banco)
    const novaAgenda = async (empresa) => (await banco.query(
      `insert into public.agendas (empresa_id, nome) values ($1, 'Sala') returning id`, [empresa.id])).rows[0].id
    const [sala, outraSala, salaDaB] = [await novaAgenda(A), await novaAgenda(A), await novaAgenda(B)]
    const sql = `insert into public.agendamentos (empresa_id, agenda_id, contato_id, comeca_em, termina_em, situacao)
      values ($1, $2, $3, $4, $5, $6)`
    const as = (hora) => `2026-03-02 ${hora}-03`
    const marcar = (agenda, de, ate, situacao = 'marcado') =>
      tentar(banco, A.atendente, sql, [A.id, agenda, A.contato, as(de), as(ate), situacao])

    await banco.query(sql, [A.id, sala, A.contato, as('09:00'), as('10:00'), 'marcado'])
    for (const [de, ate] of [['09:00', '10:00'], ['09:30', '10:30'], ['08:30', '09:30'], ['09:15', '09:45'], ['08:00', '11:00']]) {
      assert.equal((await marcar(sala, de, ate)).codigo, '23P01', `${de} às ${ate}`)
    }
    assert.equal((await marcar(sala, '10:00', '11:00')).afetadas, 1, 'um termina quando o outro começa')
    assert.equal((await marcar(outraSala, '09:00', '10:00')).afetadas, 1, 'outra sala, mesma hora')
    assert.equal((await marcar(sala, '09:00', '10:00', 'cancelado')).afetadas, 1, 'cancelado não ocupa')

    // Ocupada ou livre, a sala da B responde a mesma coisa para quem é da A.
    await banco.query(sql, [B.id, salaDaB, B.contato, as('09:00'), as('10:00'), 'marcado'])
    const [ocupada, livre] = [await marcar(salaDaB, '09:00', '10:00'), await marcar(salaDaB, '15:00', '16:00')]
    assert.equal(ocupada.codigo, '23503')
    assert.equal(livre.codigo, ocupada.codigo)
  })

  test('aceite de mensagem: a data e a origem andam juntas', async (t) => {
    const banco = await criarBanco({ migrations: [...lerMigrations(), sqlDe('integracoes-e-whatsapp.md')] })
    t.after(() => banco.close())
    const { A } = await semear(banco)
    const anotar = (quando, onde) => tentar(banco, A.atendente,
      'update public.contatos set aceitou_em = $1, origem_do_aceite = $2 where empresa_id = $3', [quando, onde, A.id])
    assert.equal((await anotar('2026-03-02 09:00-03', 'ficha assinada')).afetadas, 1)
    assert.equal((await anotar(null, null)).afetadas, 1)
    assert.equal((await anotar('2026-03-02 09:00-03', null)).codigo, '23514')
    assert.equal((await anotar(null, 'ficha assinada')).codigo, '23514')
  })

  test('arquivos: cada empresa só alcança a própria pasta', async (t) => {
    const banco = await criarBanco({ migrations: [...lerMigrations(), sqlDe('isolamento-entre-empresas.md')] })
    t.after(() => banco.close())
    const { A, B } = await semear(banco)
    const guardar = `insert into storage.objects (bucket_id, name) values ('anexos', $1)`
    await banco.query(guardar, [`${A.id}/contrato.pdf`])
    await banco.query(guardar, [`${B.id}/contrato.pdf`])

    const visto = await tentar(banco, A.atendente, 'select name from storage.objects')
    assert.deepEqual(visto.linhas, [{ name: `${A.id}/contrato.pdf` }])
    assert.equal((await tentar(banco, A.dono, guardar, [`${B.id}/intruso.pdf`])).codigo, '42501')
    assert.equal((await tentar(banco, A.dono, guardar, ['solto.pdf'])).codigo, '42501')
    assert.equal((await tentar(banco, A.atendente, guardar, [`${A.id}/novo.pdf`])).afetadas, 1)
    const apagar = 'delete from storage.objects where name like $1'
    assert.equal((await tentar(banco, A.dono, apagar, [`${B.id}/%`])).afetadas, 0)
    assert.equal((await tentar(banco, A.atendente, apagar, [`${A.id}/%`])).afetadas, 0)
    assert.equal((await tentar(banco, A.gestor, apagar, [`${A.id}/%`])).afetadas, 1)
  })

  // A pessoa vai querer apertar a receita. As três funções do Storage precisam existir no banco de teste dela.
  test('arquivos: a regra "só PDF", escrita com as funções do Storage, roda e vale', async (t) => {
    const soPdf = { nome: 'so-pdf', sql: `create policy so_pdf on storage.objects as restrictive for insert to authenticated
      with check (storage.extension(name) = 'pdf' and storage.filename(name) <> '.pdf');` }
    const banco = await criarBanco({ migrations: [...lerMigrations(), sqlDe('isolamento-entre-empresas.md'), soPdf] })
    t.after(() => banco.close())
    const { A } = await semear(banco)
    const guardar = (nome) => tentar(banco, A.dono, `insert into storage.objects (bucket_id, name) values ('anexos', $1)`, [`${A.id}/${nome}`])
    assert.equal((await guardar('v1.2/contrato.pdf')).afetadas, 1)
    for (const nome of ['contrato.pdf.exe', '.pdf', 'pasta.pdf/foto.png']) assert.equal((await guardar(nome)).codigo, '42501', nome)
  })

  test('vendas do mês: do primeiro instante até antes do mês seguinte, no relógio da empresa', async (t) => {
    const banco = await criarBanco({ migrations: [...lerMigrations(), sqlDe('dinheiro-data-e-fuso.md')] })
    t.after(() => banco.close())
    const { A } = await semear(banco)
    // Um dia de distância entre os dois relógios: em qualquer hora, um deles discorda do servidor.
    for (const fuso of ['Pacific/Kiritimati', 'Pacific/Pago_Pago', 'America/Sao_Paulo']) {
      const id = await como(banco, A.dono, async (tx) =>
        (await tx.query('select public.criar_empresa($1, $2) as id', [fuso, fuso])).rows[0].id)
      const contato = (await banco.query(`insert into public.contatos (empresa_id, nome) values ($1, 'C') returning id`, [id])).rows[0].id
      await banco.exec('set session_replication_role = replica') // o gatilho carimbaria a hora de agora
      await banco.query(`
        with mes as (select date_trunc('month', now() at time zone $3) as inicio)
        insert into public.negocios (empresa_id, contato_id, titulo, situacao, valor_centavos, fechado_em)
        select $1, $2, 'N', situacao, valor, quando at time zone $3 from mes, lateral (values
          ('ganho', 1, inicio - interval '1 microsecond'), ('ganho', 10, inicio),
          ('ganho', 100, inicio + interval '1 month' - interval '1 microsecond'), ('ganho', 1000, inicio + interval '1 month'),
          ('perdido', 10000, inicio)) as v (situacao, valor, quando)`, [id, contato, fuso])
      await banco.exec('set session_replication_role = origin')

      const somar = (quem) => tentar(banco, quem, 'select * from public.vendas_do_mes($1)', [id])
      assert.deepEqual((await somar(A.dono)).linhas, [{ quantidade: 2, total_centavos: 110 }], fuso)
      assert.deepEqual((await somar(A.gestor)).linhas, [{ quantidade: 0, total_centavos: 0 }], 'quem é de fora não soma nada')
    }
  })
})

describe('comandos do SKILL.md', () => {
  // Quem instala com `npx skills add` já tem `.claude` e `skills-lock.json` na pasta, e o create-next-app recusa.
  test('trazer o projeto novo para cima não apaga nem troca nada que já existia', () => {
    const [bloco] = blocos(readFileSync(path.join(SKILL, 'SKILL.md'), 'utf8').replaceAll('\r\n', '\n'), 'bash')
      .filter((b) => b.includes('create-next-app'))
    assert.ok(bloco, 'o SKILL.md não ensina a criar o projeto')
    const mover = bloco.split('\n').find((linha) => linha.startsWith('node -e '))
    assert.ok(mover, 'falta o comando que traz os arquivos para cima')
    const [, nome] = /create-next-app@latest (\S+)/.exec(bloco)

    const pasta = pastaNova()
    const por = (arquivo, texto) => {
      mkdirSync(path.dirname(path.join(pasta, arquivo)), { recursive: true })
      writeFileSync(path.join(pasta, arquivo), texto)
    }
    const ler = (arquivo) => readFileSync(path.join(pasta, arquivo), 'utf8')
    por('.claude/skills/x/SKILL.md', 'a skill')
    por('skills-lock.json', 'a trava')
    por('docs/plano.md', 'o plano')
    por('README.md', 'o meu')
    for (const arquivo of ['package.json', '.gitignore', 'app/page.tsx', 'README.md']) por(`${nome}/${arquivo}`, 'do Next.js')

    const r = spawnSync(mover, { cwd: pasta, shell: true, encoding: 'utf8' })
    assert.equal(r.status, 0, r.stderr)
    for (const arquivo of ['package.json', '.gitignore', 'app/page.tsx']) assert.equal(ler(arquivo), 'do Next.js')
    assert.deepEqual(['.claude/skills/x/SKILL.md', 'skills-lock.json', 'docs/plano.md', 'README.md'].map(ler),
      ['a skill', 'a trava', 'o plano', 'o meu'])
    assert.match(r.stdout, /README\.md/, 'o que sobrou aparece na tela')
    assert.deepEqual(readdirSync(path.join(pasta, nome)), ['README.md'])
  })
})

describe('TypeScript das referências', () => {
  // Tira o exemplo do documento, grava ao lado dos modelos e importa.
  const importar = async (referencia, funcao) => {
    const bloco = blocos(lerReferencia(referencia), 'ts').find((b) => b.includes(`function ${funcao}(`))
    assert.ok(bloco, `${referencia} não tem ${funcao}`)
    const pasta = pastaNova()
    copyFileSync(path.join(MODELOS, 'tentativas.ts'), path.join(pasta, 'tentativas.ts'))
    writeFileSync(path.join(pasta, 'exemplo.ts'), bloco) // do jeito que está escrito: é assim que a pessoa vai copiar
    return (await import(pathToFileURL(path.join(pasta, 'exemplo.ts')).href))[funcao]
  }

  test('o dia da empresa não é o dia do servidor', async () => {
    const diaNaEmpresa = await importar('dinheiro-data-e-fuso.md', 'diaNaEmpresa')
    const noveDaNoite = new Date('2026-04-01T00:30:00Z')
    assert.equal(diaNaEmpresa(noveDaNoite, 'America/Sao_Paulo'), '2026-03-31')
    assert.equal(diaNaEmpresa(noveDaNoite, 'UTC'), '2026-04-01')
    assert.equal(diaNaEmpresa(new Date('2026-01-05T12:00:00Z'), 'America/Sao_Paulo'), '2026-01-05')
  })

  test('a assinatura do webhook só passa se o corpo, o segredo e o cabeçalho baterem', async () => {
    const assinaturaConfere = await importar('integracoes-e-whatsapp.md', 'assinaturaConfere')
    const corpo = '{"entry":[{"texto":"olá, ção"}]}'
    const assinar = (texto, segredo) => `sha256=${createHmac('sha256', segredo).update(texto).digest('hex')}`
    const certa = assinar(corpo, 'segredo-de-teste')
    assert.equal(assinaturaConfere(corpo, certa, 'segredo-de-teste'), true)
    assert.equal(assinaturaConfere(`${corpo} `, certa, 'segredo-de-teste'), false, 'corpo mexido')
    assert.equal(assinaturaConfere(corpo, certa, 'outro'), false, 'outro segredo')
    for (const cabecalho of [null, '', 'sha256=', certa.slice(0, -1), certa.replace('sha256=', '')]) {
      assert.equal(assinaturaConfere(corpo, cabecalho, 'segredo-de-teste'), false, String(cabecalho))
    }
    // Esqueceram de configurar o segredo: a porta fica fechada, mesmo para quem assina com o vazio.
    assert.equal(assinaturaConfere(corpo, assinar(corpo, ''), ''), false)
    assert.equal(assinaturaConfere(corpo, certa, undefined), false)
  })

  test('o erro do WhatsApp se lê pelo código, e não pelo status', async () => {
    const lerRespostaDaMeta = await importar('integracoes-e-whatsapp.md', 'lerRespostaDaMeta')
    const erro = (code) => ({ error: { code, message: 'x' } })
    // A chave, a permissão, o pagamento ou o número de quem manda. A próxima mensagem da mesma empresa daria igual.
    for (const codigo of [0, 3, 10, 33, 190, 200, 240, 299, 368, 131005, 131031, 131037, 131042, 131045, 133010]) {
      for (const status of [400, 401, 403, 500]) assert.deepEqual(lerRespostaDaMeta(status, erro(codigo)), { tipo: 'conta-recusada' }, `${codigo}`)
    }
    for (const codigo of [4, 80007, 130429, 131048, 131056, 131064]) {
      assert.deepEqual(lerRespostaDaMeta(400, erro(codigo), '120'), { tipo: 'http', status: 429, tentarDepoisDe: '120' }, `${codigo}`)
    }
    for (const codigo of [2, 131000, 131016, 131057, 133004, 2494100]) assert.equal(lerRespostaDaMeta(400, erro(codigo)).status, 503, `${codigo}`)
    // O defeito é desta mensagem: número que não recebe, janela fechada, campo errado, país. A conta está boa.
    for (const codigo of [131026, 131047, 100, 130497]) {
      for (const status of [400, 401, 403]) assert.equal(lerRespostaDaMeta(status, erro(codigo)).status, 400, `${codigo} com ${status}`)
    }
    assert.equal(lerRespostaDaMeta(500, erro(999_999)).status, 500, 'código novo, e o outro lado caiu')
    for (const corpo of [{ messages: [{ id: 'wamid.1' }] }, null, undefined, '<html>', {}, { error: null }, { error: { code: '190' } }]) {
      for (const status of [200, 401, 503]) assert.equal(lerRespostaDaMeta(status, corpo).status, status)
    }
  })

  describe('a batida da fila', () => {
    // O `rpc` do supabase-js, falando com o banco de teste.
    const cliente = (banco) => ({
      async rpc(funcao, argumentos) {
        const nomes = Object.keys(argumentos)
        try {
          const { rows } = await como(banco, 'servidor', (tx) => tx.query(
            `select * from public.${funcao}(${nomes.map((n, i) => `${n} => $${i + 1}`).join(', ')})`, Object.values(argumentos)))
          return { data: rows, error: null }
        } catch (erro) {
          return { data: null, error: { message: erro.message } }
        }
      },
    })
    const http = (status, idNoProvedor) => ({ resposta: { tipo: 'http', status }, idNoProvedor })

    // `respostas`: o que o outro lado responde a cada mensagem. As de `daB` são da outra empresa.
    async function rodar(t, respostas, daB = []) {
      const mandarLote = await importar('integracoes-e-whatsapp.md', 'mandarLote')
      const banco = await criarBanco()
      t.after(() => banco.close())
      const { A, B } = await semear(banco)
      await banco.query('delete from public.fila_de_envio')
      for (const [i, chave] of Object.keys(respostas).entries()) {
        const empresa = daB.includes(chave) ? B : A
        await banco.query(`insert into public.fila_de_envio (empresa_id, contato_id, canal, texto, chave_unica, proxima_tentativa_em)
          values ($1, $2, 'whatsapp', $3, $3, now() - interval '1 hour' + $4 * interval '1 second')`, [empresa.id, empresa.contato, chave, i])
      }
      const mandados = []
      const devolvido = await mandarLote(cliente(banco), (envio) => {
        mandados.push(envio.texto)
        const resposta = respostas[envio.texto]
        if (resposta instanceof Error) throw resposta
        return Promise.resolve(resposta)
      })
      const { rows } = await banco.query(`select chave_unica, estado, id_no_provedor, ultimo_erro,
        proxima_tentativa_em > now() as espera from public.fila_de_envio order by chave_unica`)
      return { A, B, devolvido, mandados, fila: Object.fromEntries(rows.map(({ chave_unica: chave, ...resto }) => [chave, resto])) }
    }

    test('anota o que aconteceu com cada mensagem', async (t) => {
      const { devolvido, fila } = await rodar(t, {
        a: http(200, 'wamid.1'), b: http(500), c: http(400), d: { resposta: { tipo: 'sem-resposta' } },
      })
      assert.deepEqual(devolvido, { contasRecusadas: [] })
      assert.deepEqual(fila.a, { estado: 'enviado', id_no_provedor: 'wamid.1', ultimo_erro: null, espera: false })
      assert.deepEqual([fila.b.estado, fila.b.espera], ['na_fila', true])
      assert.equal(fila.c.estado, 'falhou')
      assert.equal(fila.d.estado, 'incerto')
    })

    // Antes, o lote parava na primeira recusa, e a chave vencida de uma empresa segurava a mensagem de todas.
    test('a conta de uma empresa foi recusada: as mensagens dela esperam, as das outras saem, e alguém é avisado', async (t) => {
      const { A, devolvido, mandados, fila } = await rodar(t, {
        a: http(401), b: http(200, 'wamid.1'), c: { resposta: { tipo: 'conta-recusada' } }, d: http(200, 'wamid.2'),
      }, ['b', 'd'])
      assert.deepEqual(devolvido, { contasRecusadas: [A.id] }, 'uma vez só, mesmo com duas recusas')
      assert.deepEqual([...mandados].sort(), ['a', 'b', 'c', 'd'])
      for (const chave of ['b', 'd']) assert.equal(fila[chave].estado, 'enviado')
      for (const chave of ['a', 'c']) {
        assert.deepEqual([fila[chave].estado, fila[chave].espera], ['na_fila', true], chave)
        assert.match(fila[chave].ultimo_erro, /conta/)
      }
    })

    test('uma mensagem dá erro no meio do código: ela fica anotada, e o resto do lote sai', async (t) => {
      const semConexao = Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } })
      const { devolvido, fila } = await rodar(t, { a: new Error('?'), b: semConexao, c: http(200, 'wamid.1') })
      assert.deepEqual([fila.a.estado, fila.b.estado, fila.c.estado], ['incerto', 'na_fila', 'enviado'])
      assert.equal(fila.b.espera, true, 'nem conectou: pode tentar de novo')
      assert.deepEqual(devolvido, { contasRecusadas: [] })
    })
  })
})
