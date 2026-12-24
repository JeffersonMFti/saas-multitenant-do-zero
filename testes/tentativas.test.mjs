// A decisão de tentar de novo: o que sai repetido incomoda o cliente, o que não sai perde a venda.
import test, { describe } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { once } from 'node:events'
import { contaRecusada, decidirTentativa, lerErroDeRede, MAXIMO_DE_TENTATIVAS } from '../saas-multitenant-do-zero/modelos/tentativas.ts'

const AGORA = new Date('2026-12-01T12:00:00.000Z')
const decidir = (resposta, extra = {}) => decidirTentativa({ resposta, tentativa: 1, agora: AGORA, sorteio: 1, ...extra })
const status = (codigo, tentarDepoisDe = null) => ({ tipo: 'http', status: codigo, tentarDepoisDe })
const segundosAte = (d) => (d.quando.getTime() - AGORA.getTime()) / 1000

describe('o que a resposta quer dizer', () => {
  test('2xx é enviado', () => {
    for (const s of [200, 201, 202, 204]) assert.deepEqual(decidir(status(s)), { resultado: 'enviado' })
  })

  test('4xx não se repete: o pedido está errado e vai continuar errado', () => {
    for (const s of [400, 404, 409, 422]) {
      const d = decidir(status(s))
      assert.equal(d.resultado, 'falhou', String(s))
      assert.match(d.motivo, new RegExp(String(s)))
    }
  })

  test('redirecionamento também não: o endereço está errado', () => {
    assert.equal(decidir(status(302)).resultado, 'falhou')
  })

  test('429 e 5xx se repetem mais tarde', () => {
    for (const s of [429, 500, 502, 503]) assert.equal(decidir(status(s)).resultado, 'tentar_de_novo', String(s))
  })

  test('nem saiu daqui: pode repetir sem medo', () => {
    assert.equal(decidir({ tipo: 'nao-saiu' }).resultado, 'tentar_de_novo')
  })

  test('saiu e ninguém respondeu: incerto, nunca "falhou" e nunca repetido às cegas', () => {
    assert.equal(decidir({ tipo: 'sem-resposta' }).resultado, 'incerto')
    assert.equal(decidir(status(504)).resultado, 'incerto', '504 é o intermediário dizendo que ele também ficou sem resposta')
  })

  test('código que não existe não vira sucesso nem repetição', () => {
    for (const s of [0, 99, 600, NaN]) assert.equal(decidir(status(s)).resultado, 'incerto', String(s))
  })

  test('com fornecedor que reconhece pedido repetido, o incerto pode voltar', () => {
    for (const r of [{ tipo: 'sem-resposta' }, status(504)]) {
      assert.equal(decidir(r, { fornecedorIgnoraRepetido: true }).resultado, 'tentar_de_novo')
    }
  })
})

// 401 e 403 ficavam junto dos outros 4xx, e "a chave venceu" virava "a mensagem está errada". A mensagem está certa: ela
// espera alguém acertar a conta.
describe('a conta foi recusada', () => {
  const RECUSAS = [status(401), status(403), { tipo: 'conta-recusada' }]

  test('a mensagem espera 15 minutos, tempo de alguém trocar a chave', () => {
    for (const r of RECUSAS) {
      for (const [tentativa, sorteio] of [[1, 0], [1, 1], [7, 0.5]]) {
        const d = decidir(r, { tentativa, sorteio })
        assert.equal(d.resultado, 'tentar_de_novo')
        assert.equal(segundosAte(d), 900)
        assert.match(d.motivo, /conta/)
      }
    }
  })

  test('se o outro lado pediu mais, espera mais', () => {
    assert.equal(segundosAte(decidir(status(403, '3600'))), 3600)
    assert.equal(segundosAte(decidir(status(403, '60'))), 900)
  })

  test('não espera para sempre: no máximo de tentativas, falhou, e o motivo diz que é a conta', () => {
    for (const r of RECUSAS) {
      const d = decidir(r, { tentativa: MAXIMO_DE_TENTATIVAS })
      assert.equal(d.resultado, 'falhou')
      assert.match(d.motivo, /conta/)
    }
  })

  test('dá para perguntar se foi isso, para avisar quem cuida da empresa', () => {
    for (const r of RECUSAS) assert.equal(contaRecusada(r), true)
    for (const r of [status(200), status(400), status(429), status(500), { tipo: 'nao-saiu' }, { tipo: 'sem-resposta' }]) {
      assert.equal(contaRecusada(r), false)
    }
  })
})

describe('quando tentar de novo', () => {
  test('a espera dobra a cada vez e tem teto de uma hora', () => {
    const esperas = [1, 2, 3, 4, 5].map((tentativa) => segundosAte(decidir(status(503), { tentativa })))
    assert.deepEqual(esperas, [30, 60, 120, 240, 480])
    assert.equal(segundosAte(decidir(status(503), { tentativa: 12, maximo: 99 })), 3600)
    assert.equal(segundosAte(decidir(status(503), { tentativa: 5000, maximo: 9999 })), 3600)
  })

  test('o sorteio espalha: nem todo mundo volta no mesmo segundo', () => {
    assert.equal(segundosAte(decidir(status(503), { sorteio: 0 })), 15)
    assert.equal(segundosAte(decidir(status(503), { sorteio: 0.5 })), 22.5)
  })

  test('se o outro lado disse quanto esperar, vale o que ele disse', () => {
    assert.equal(segundosAte(decidir(status(429, '120'))), 120)
    assert.equal(segundosAte(decidir(status(503, 'Tue, 01 Dec 2026 12:05:00 GMT'))), 300)
    assert.equal(segundosAte(decidir(status(429, '5'), { sorteio: 1 })), 30, 'nunca antes da nossa espera')
  })

  test('pedido de espera sem sentido é ignorado', () => {
    for (const texto of ['', 'logo', '-10', 'Tue, 01 Dec 2020 12:00:00 GMT']) {
      assert.equal(segundosAte(decidir(status(429, texto))), 30, texto)
    }
  })

  test('espera de mais de um dia vira falha, à vista de uma pessoa', () => {
    assert.equal(decidir(status(429, String(3 * 86_400))).resultado, 'falhou')
  })
})

describe('desistir', () => {
  test('depois do máximo, falhou, e diz por quê', () => {
    assert.equal(decidir(status(503), { tentativa: MAXIMO_DE_TENTATIVAS - 1 }).resultado, 'tentar_de_novo')
    const d = decidir(status(503), { tentativa: MAXIMO_DE_TENTATIVAS })
    assert.equal(d.resultado, 'falhou')
    assert.match(d.motivo, /503/)
    assert.match(d.motivo, new RegExp(`${MAXIMO_DE_TENTATIVAS} tentativas`))
  })

  test('o que era incerto continua incerto no fim: ele pode ter saído', () => {
    const d = decidir({ tipo: 'sem-resposta' }, { tentativa: MAXIMO_DE_TENTATIVAS, fornecedorIgnoraRepetido: true })
    assert.equal(d.resultado, 'incerto')
  })
})

describe('ler o erro que o fetch lança', () => {
  const tentar = async (porta) => {
    try {
      await fetch(`http://127.0.0.1:${porta}/`, { method: 'POST', body: 'oi', signal: AbortSignal.timeout(300) })
    } catch (erro) {
      return lerErroDeRede(erro)
    }
    return assert.fail('era para dar erro')
  }
  const comServidor = async (aoReceber, usar) => {
    const servidor = http.createServer(aoReceber)
    servidor.listen(0, '127.0.0.1')
    await once(servidor, 'listening')
    try {
      return await usar(servidor.address().port)
    } finally {
      servidor.closeAllConnections()
      await new Promise((fim) => servidor.close(fim))
    }
  }

  test('ninguém atendeu: não saiu', async () => {
    const porta = await comServidor(() => {}, (p) => p)
    assert.deepEqual(await tentar(porta), { tipo: 'nao-saiu' })
  })

  test('atendeu e não respondeu a tempo: sem resposta', async () => {
    assert.deepEqual(await comServidor(() => {}, tentar), { tipo: 'sem-resposta' })
  })

  test('atendeu e desligou no meio: sem resposta', async () => {
    assert.deepEqual(await comServidor((pedido) => pedido.socket.destroy(), tentar), { tipo: 'sem-resposta' })
  })

  test('erro que ninguém conhece fica do lado seguro', () => {
    for (const erro of [new Error('?'), null, undefined, 'texto', { cause: 'x' }]) {
      assert.deepEqual(lerErroDeRede(erro), { tipo: 'sem-resposta' })
    }
  })
})
