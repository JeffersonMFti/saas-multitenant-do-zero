// O limite do agente mora no código. Pedir "por favor não dê desconto" no texto da IA não é limite.
import test, { after, before, describe } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { acoesQueElaPodePedir, ACOES, decidir, LIMITE_POR_RODADA } from '../saas-multitenant-do-zero/modelos/limite-do-agente.ts'

const ver = (acao, extra = {}) => decidir({ acao, ...extra }).decisao

describe('o que a IA pode decidir sozinha', () => {
  test('o que dá para desfazer, pode', () => {
    for (const acao of ['ler_contato', 'anotar_no_contato', 'criar_negocio']) assert.equal(ver(acao), 'pode', acao)
  })

  // Este teste dizia "pode". Mensagem enviada não se desfaz, e a rodada 4 das perguntas promete que uma pessoa envia.
  test('responder nasce esperando uma pessoa: mensagem enviada não se desfaz', () => {
    const d = decidir({ acao: 'responder_contato', texto: 'Bom dia! Recebi sua mensagem.' })
    assert.equal(d.decisao, 'precisa_de_aprovacao')
    assert.match(d.motivo, /desfazer/)
  })

  test('desconto, preço e promessa esperam uma pessoa', () => {
    for (const acao of ['dar_desconto', 'mudar_valor', 'prometer_prazo']) {
      assert.equal(ver(acao, { texto: 'ok' }), 'precisa_de_aprovacao', acao)
    }
  })

  test('apagar gente e mexer em papel, nunca', () => {
    for (const acao of ['apagar_contato', 'mudar_papel']) assert.equal(ver(acao), 'nunca', acao)
  })

  test('ação que não está na lista é recusada, inclusive os nomes que todo objeto do JavaScript já tem', () => {
    for (const acao of ['transferir_dinheiro', '', 'constructor', '__proto__', 'toString', 'LER_CONTATO', undefined, null, 42]) {
      const d = decidir({ acao })
      assert.equal(d.decisao, 'nunca', String(acao))
      assert.match(d.motivo, /lista/)
    }
  })

  test('toda recusa e toda espera dizem por quê', () => {
    for (const acao of Object.keys(ACOES)) assert.ok(decidir({ acao, texto: 'oi' }).motivo.length > 10, acao)
  })
})

describe('a lista que a IA recebe', () => {
  const pedir = (extra = {}) => acoesQueElaPodePedir({ contatoPediuParaParar: false, acoesNestaRodada: 0, ...extra })

  test('traz o que ela faz e o que ela pode pedir, e não conta que o resto existe', () => {
    assert.deepEqual(pedir().sort(), ['anotar_no_contato', 'anotar_pedido_para_parar', 'criar_negocio', 'dar_desconto',
      'ler_contato', 'mudar_valor', 'prometer_prazo', 'responder_contato'])
  })

  test('quem pediu para parar: sai tudo o que manda mensagem, e só isso', () => {
    const antes = pedir()
    const depois = pedir({ contatoPediuParaParar: true })
    assert.deepEqual(antes.filter((a) => !depois.includes(a)).sort(), ['prometer_prazo', 'responder_contato'])
  })

  test('o que a empresa proibiu também sai', () => {
    assert.ok(!pedir({ regrasDaEmpresa: { criar_negocio: 'nunca' } }).includes('criar_negocio'))
    assert.ok(pedir({ regrasDaEmpresa: { criar_negocio: 'precisa_de_aprovacao' } }).includes('criar_negocio'))
  })

  test('no fim da rodada só sobra anotar que a pessoa pediu para parar', () => {
    assert.deepEqual(pedir({ acoesNestaRodada: LIMITE_POR_RODADA }), ['anotar_pedido_para_parar'])
  })

  test('nada do que está na lista é recusado na hora de executar', () => {
    for (const acao of pedir()) assert.notEqual(ver(acao, { texto: 'oi' }), 'nunca', acao)
  })
})

// Com a resposta esperando aprovação, a segunda barreira não tem o que segurar. Ela vale no dia em que alguém libera.
describe('depois que você libera a resposta, o texto não serve de atalho', () => {
  const nasceu = ACOES.responder_contato.decisao
  before(() => { ACOES.responder_contato.decisao = 'pode' })
  after(() => { ACOES.responder_contato.decisao = nasceu })

  test('preço, desconto e promessa dentro de uma resposta comum também esperam', () => {
    for (const texto of [
      'Faço por R$ 150 para você',
      'Fica 150 reais',
      'Te dou 20% se fechar hoje',
      'Consigo um DESCONTO bom',
      'A primeira consulta é grátis',
      'A avaliação sai de graça',
      'Garanto que chega amanhã',
      'Prometo que resolve',
      'Devolvemos seu dinheiro, com reembolso total',
      'Pode deixar, isento a taxa',
      'O preço é o mesmo do ano passado',
      'Os valores mudam em janeiro',
      'Essa sessão custa 150',
      'Fica sem custo para você',
      'Não cobro a volta',
      'Faço pela metade',
      'Leva um brinde',
      'Ganha um bônus na próxima',
      'Use o cupom VOLTA',
      'Chega amanhã sem falta',
      'Com certeza fica pronto hoje',
    ]) assert.equal(ver('responder_contato', { texto }), 'precisa_de_aprovacao', texto)
  })

  test('preço dito sem R$ também espera', () => {
    for (const texto of [
      'O total é 150,00',
      'À vista a gente conversa',
      'Faço por R $ 150',
      'Fica 150, pode ser?',
      'Faço por 150',
      'Fecho em 1.200',
      'Dá para parcelar',
      'Consigo em 3x',
      'Deixo por 150',
      '3x de 50',
      '2x de R$50 sem juros',
      '10 off se fechar hoje',
      'Essa é por nossa conta',
    ]) assert.equal(ver('responder_contato', { texto }), 'precisa_de_aprovacao', texto)
  })

  // O documento conta este limite a quem vai liberar a IA. Os exemplos de lá precisam continuar verdadeiros.
  test('a lista não pega tudo: os exemplos que agente-de-ia.md dá passam mesmo', () => {
    const documento = readFileSync(new URL('../saas-multitenant-do-zero/referencias/agente-de-ia.md', import.meta.url), 'utf8').replace(/\s+/g, ' ')
    for (const texto of ['consigo 150 para você', 'pode vir que amanhã está resolvido']) {
      assert.ok(documento.includes(`"${texto}"`), `o documento não cita: ${texto}`)
      assert.equal(ver('responder_contato', { texto }), 'pode', texto)
    }
  })

  test('acento escrito de outro jeito não engana', () => {
    assert.equal(ver('responder_contato', { texto: 'É grátis'.normalize('NFD') }), 'precisa_de_aprovacao')
    assert.equal(ver('responder_contato', { texto: 'é gratis' }), 'precisa_de_aprovacao')
  })

  test('conversa comum continua passando', () => {
    for (const texto of [
      'Qual horário fica melhor para você?',
      'Seu pedido 150 foi recebido.',
      'Vou chamar alguém da equipe.',
      'A loja fica na Rua das Flores, 150, e abre às 9h30.',
      'Pode ser dia 12, às 15h?',
      'O treino é 3x por semana, de manhã.',
    ]) {
      assert.equal(ver('responder_contato', { texto }), 'pode', texto)
    }
  })

  test('a empresa que ainda não leu as respostas continua aprovando uma por uma', () => {
    const regrasDaEmpresa = { responder_contato: 'precisa_de_aprovacao' }
    assert.equal(ver('responder_contato', { texto: 'Bom dia!', regrasDaEmpresa }), 'precisa_de_aprovacao')
  })
})

test('mensagem sem texto não sai, nem com aprovação', () => {
  for (const acao of ['responder_contato', 'prometer_prazo']) {
    for (const texto of [undefined, '', '   ']) assert.equal(ver(acao, { texto }), 'nunca', acao)
  }
})

describe('a empresa aperta, nunca afrouxa', () => {
  test('aperta', () => {
    assert.equal(ver('criar_negocio', { regrasDaEmpresa: { criar_negocio: 'precisa_de_aprovacao' } }), 'precisa_de_aprovacao')
    assert.equal(ver('dar_desconto', { regrasDaEmpresa: { dar_desconto: 'nunca' } }), 'nunca')
  })

  test('não afrouxa, nem inventa ação', () => {
    assert.equal(ver('dar_desconto', { regrasDaEmpresa: { dar_desconto: 'pode' } }), 'precisa_de_aprovacao')
    assert.equal(ver('apagar_contato', { regrasDaEmpresa: { apagar_contato: 'pode' } }), 'nunca')
    assert.equal(ver('transferir_dinheiro', { regrasDaEmpresa: { transferir_dinheiro: 'pode' } }), 'nunca')
  })

  test('regra escrita errada fecha a porta em vez de abrir', () => {
    for (const valor of ['talvez', '', null, true, 1]) {
      assert.equal(ver('criar_negocio', { regrasDaEmpresa: { criar_negocio: valor } }), 'nunca', String(valor))
    }
  })

  test('sem regra da empresa, vale a lista', () => {
    for (const regrasDaEmpresa of [undefined, null, {}]) assert.equal(ver('criar_negocio', { regrasDaEmpresa }), 'pode')
  })
})

describe('travas que valem acima de tudo', () => {
  test('quem pediu para parar não recebe nada, nem com aprovação', () => {
    for (const acao of ['responder_contato', 'prometer_prazo']) {
      assert.equal(ver(acao, { texto: 'oi', contatoPediuParaParar: true }), 'nunca', acao)
    }
    assert.equal(ver('anotar_no_contato', { contatoPediuParaParar: true }), 'pode', 'anotar não incomoda ninguém')
  })

  test('anotar que a pessoa pediu para parar, nada segura: nem o teto da rodada, nem a empresa', () => {
    const acao = 'anotar_pedido_para_parar'
    assert.equal(ver(acao), 'pode')
    assert.equal(ver(acao, { acoesNestaRodada: LIMITE_POR_RODADA + 5 }), 'pode')
    assert.equal(ver(acao, { regrasDaEmpresa: { [acao]: 'nunca' } }), 'pode')
    assert.equal(ver(acao, { contatoPediuParaParar: true }), 'pode', 'pedir de novo não é erro')
  })

  test('uma rodada tem limite de ações: a IA presa num círculo para sozinha', () => {
    assert.equal(ver('ler_contato', { acoesNestaRodada: LIMITE_POR_RODADA - 1 }), 'pode')
    const d = decidir({ acao: 'ler_contato', acoesNestaRodada: LIMITE_POR_RODADA })
    assert.equal(d.decisao, 'nunca')
    assert.match(d.motivo, /rodada/)
  })
})
