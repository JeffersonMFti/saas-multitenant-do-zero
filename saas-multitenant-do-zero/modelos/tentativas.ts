// Deu errado ao mandar. E agora: tento de novo, desisto ou paro para alguém conferir?
//
// Só decide. Quem manda a mensagem e quem grava no banco é o seu código. O `resultado` e o `quando` daqui
// são os mesmos que a função registrar_resultado_do_envio, da fundacao.sql, espera receber.
//
// A hora e o sorteio chegam de fora (`agora` e `sorteio`), porque assim dá para testar com o relógio parado:
//
//   let resposta: Resposta
//   try {
//     const r = await fetch(endereco, { ...pedido, signal: AbortSignal.timeout(15_000) })
//     resposta = { tipo: 'http', status: r.status, tentarDepoisDe: r.headers.get('retry-after') }
//   } catch (erro) {
//     resposta = lerErroDeRede(erro)
//   }
//   const decisao = decidirTentativa({ resposta, tentativa: envio.tentativas, agora: new Date(), sorteio: Math.random() })

export type Resposta =
  /** O outro lado respondeu. `tentarDepoisDe` é o cabeçalho Retry-After, se veio. */
  | { tipo: 'http'; status: number; tentarDepoisDe?: string | null }
  /** Nem conectou: a mensagem com certeza não saiu. */
  | { tipo: 'nao-saiu' }
  /** Conectou e a resposta não veio: a mensagem pode ter saído. */
  | { tipo: 'sem-resposta' }
  /** O outro lado não aceita a conta que está mandando: chave vencida, permissão que falta, pagamento em aberto. */
  | { tipo: 'conta-recusada' }

export type Decisao =
  | { resultado: 'enviado' }
  | { resultado: 'tentar_de_novo'; quando: Date; motivo: string }
  | { resultado: 'falhou' | 'incerto'; motivo: string }

/** Oito tentativas com a espera dobrando cobrem de meia a uma hora fora do ar. */
export const MAXIMO_DE_TENTATIVAS = 8
const PRIMEIRA_ESPERA = 30
const MAIOR_ESPERA = 3_600
const ESPERA_DA_CONTA = 900
const UM_DIA = 86_400

/** O problema é da conta da empresa, e não desta mensagem? Então avise quem cuida dela: nada sai até alguém resolver. */
export function contaRecusada(resposta: Resposta): boolean {
  return resposta.tipo === 'conta-recusada' || (resposta.tipo === 'http' && (resposta.status === 401 || resposta.status === 403))
}

export function decidirTentativa(entrada: {
  resposta: Resposta
  /** Quantas vezes já tentou, contando esta. É a coluna `tentativas` da fila. */
  tentativa: number
  agora: Date
  /** Um número entre 0 e 1. Espalha as voltas, para mil mensagens não voltarem no mesmo segundo. */
  sorteio: number
  maximo?: number
  /** `true` só se o fornecedor aceita uma chave que faz ele ignorar o pedido repetido (idempotência). */
  fornecedorIgnoraRepetido?: boolean
}): Decisao {
  const { resposta, tentativa, agora, sorteio, maximo = MAXIMO_DE_TENTATIVAS, fornecedorIgnoraRepetido = false } = entrada
  const status = resposta.tipo === 'http' ? resposta.status : null
  const daConta = contaRecusada(resposta)

  if (status !== null && status >= 200 && status < 300) return { resultado: 'enviado' }

  // Tempo esgotado não é falha, é dúvida. Repetir às cegas manda a mesma mensagem duas vezes; dar como
  // falha faz alguém mandar outra na mão. 504 entra aqui: o intermediário também ficou sem resposta.
  const naoSei = resposta.tipo === 'sem-resposta' || status === 504 || (status !== null && !(status >= 200 && status <= 599))
  if (naoSei && (!fornecedorIgnoraRepetido || tentativa >= maximo)) {
    return { resultado: 'incerto', motivo: 'A mensagem saiu e ninguém respondeu. Talvez tenha chegado: olhe a conversa antes de mandar outra.' }
  }

  // Fora o 429 (pedidos demais) e a conta recusada, erro 4xx é do pedido: repetir igual dá o mesmo erro.
  if (status !== null && status >= 300 && status < 500 && status !== 429 && !daConta) {
    return { resultado: 'falhou', motivo: `O outro lado recusou, com o código ${status}. Repetir igual daria o mesmo erro.` }
  }

  const motivo = daConta ? 'O outro lado recusou a conta da empresa. Confira a chave, a permissão, o pagamento e o número que manda.'
    : status === null ? 'Não houve resposta do outro lado.'
    : `O outro lado respondeu ${status}, que costuma passar.`
  if (tentativa >= maximo) return { resultado: 'falhou', motivo: `Parei depois de ${tentativa} tentativas. ${motivo}` }

  const pedida = lerEspera(resposta.tipo === 'http' ? resposta.tentarDepoisDe : null, agora)
  if (pedida > UM_DIA) return { resultado: 'falhou', motivo: `${motivo} Ele pediu mais de um dia de espera.` }

  // A conta não se conserta em segundos: espera o tempo de alguém agir, sem gastar as tentativas todas em meia hora.
  const nossa = daConta ? ESPERA_DA_CONTA : Math.min(PRIMEIRA_ESPERA * 2 ** (tentativa - 1), MAIOR_ESPERA) * (0.5 + 0.5 * sorteio)
  return { resultado: 'tentar_de_novo', quando: new Date(agora.getTime() + Math.max(nossa, pedida) * 1_000), motivo }
}

/** Retry-After vem em segundos ou como data. O que não der para entender vale zero. */
function lerEspera(texto: string | null | undefined, agora: Date): number {
  if (!texto) return 0
  if (/^\d+$/.test(texto)) return Number(texto)
  if (!/^[A-Z][a-z]{2}, \d{2} [A-Z][a-z]{2} \d{4} \d{2}:\d{2}:\d{2} GMT$/.test(texto)) return 0
  const segundos = (Date.parse(texto) - agora.getTime()) / 1_000
  return segundos > 0 ? segundos : 0
}

// Erros em que a conexão nem abriu. Qualquer outro fica do lado seguro: pode ter saído.
const NEM_CONECTOU = new Set([
  'ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'ENETUNREACH', 'EHOSTUNREACH', 'UND_ERR_CONNECT_TIMEOUT',
])

/** Traduz o erro que o `fetch` do Node lança. */
export function lerErroDeRede(erro: unknown): Resposta {
  const codigo = (erro as { cause?: { code?: unknown } } | null | undefined)?.cause?.code
  return { tipo: typeof codigo === 'string' && NEM_CONECTOU.has(codigo) ? 'nao-saiu' : 'sem-resposta' }
}
