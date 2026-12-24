// O que a IA pode fazer sozinha, o que espera uma pessoa e o que ela não faz nunca.
//
// O limite mora aqui, e não no texto que você escreve para a IA. Texto ela pode ignorar, e quem conversa com
// ela pode convencê-la do contrário. Este arquivo não conversa com ninguém.
//
// São dois momentos: `acoesQueElaPodePedir` monta a lista que a IA recebe, e `decidir` responde na hora de
// executar. Entre um e outro o contato pode ter pedido para parar.

export type Decisao = 'pode' | 'precisa_de_aprovacao' | 'nunca'

/** `envia` marca o que chega até o contato. `sempre` marca o que nem o teto nem a empresa seguram. */
type Acao = { decisao: Decisao; envia?: true; sempre?: true }

// A lista do seu projeto fica aqui. A régua: o que dá para desfazer, pode. O que não dá, mexe em dinheiro ou
// promete algo espera uma pessoa. O que destrói ou dá poder a alguém, nunca. O que não está na lista é recusado.
export const ACOES: Readonly<Record<string, Acao>> = {
  ler_contato: { decisao: 'pode' },
  anotar_no_contato: { decisao: 'pode' },
  // Grava `contatos.nao_enviar_desde`. Quem pede para parar é atendido na hora, em todos os canais.
  anotar_pedido_para_parar: { decisao: 'pode', sempre: true },
  criar_negocio: { decisao: 'pode' },
  // Mensagem enviada não se desfaz. Troque por 'pode' depois de ler uma semana de respostas: veja agente-de-ia.md.
  responder_contato: { decisao: 'precisa_de_aprovacao', envia: true },
  dar_desconto: { decisao: 'precisa_de_aprovacao' },
  mudar_valor: { decisao: 'precisa_de_aprovacao' },
  prometer_prazo: { decisao: 'precisa_de_aprovacao', envia: true },
  apagar_contato: { decisao: 'nunca' },
  mudar_papel: { decisao: 'nunca' },
}

/** Quantas ações cabem numa rodada (uma mensagem do contato, uma resposta da IA). Sem teto, um círculo vira conta. */
export const LIMITE_POR_RODADA = 10

const PESO: Record<Decisao, number> = { pode: 0, precisa_de_aprovacao: 1, nunca: 2 }
const MOTIVO: Record<Decisao, string> = {
  pode: 'A ação está liberada na lista.',
  precisa_de_aprovacao: 'Não dá para desfazer, mexe em dinheiro ou promete algo: uma pessoa aprova antes.',
  nunca: 'A IA não faz isto, nem com aprovação.',
}

const aMaisPresa = (a: Decisao, b: Decisao): Decisao => (PESO[a] >= PESO[b] ? a : b)
// Configuração que ninguém entende fecha a porta.
const lerRegra = (valor: unknown): Decisao => (valor === 'pode' || valor === 'precisa_de_aprovacao' ? valor : 'nunca')

type Situacao = {
  /** Leia do banco agora (`contatos.nao_enviar_desde is not null`), não de uma cópia de antes. */
  contatoPediuParaParar: boolean
  acoesNestaRodada: number
  /** O que a empresa configurou. Só aperta: ninguém libera por aqui o que a lista segura. */
  regrasDaEmpresa?: Record<string, unknown> | null
}
type Resultado = { decisao: Decisao; motivo: string }
const nunca = (motivo: string): Resultado => ({ decisao: 'nunca', motivo })

/** Primeiro momento: as ferramentas que a IA recebe. O que ela não pode nem pedir, ela não fica sabendo que existe. */
export function acoesQueElaPodePedir(situacao: Situacao): string[] {
  return Object.keys(ACOES).filter((acao) => limiteDaAcao(acao, situacao).decisao !== 'nunca')
}

/** Segundo momento: na hora de executar, com o texto pronto. */
export function decidir(pedido: Situacao & {
  acao: string
  /** O texto que vai para o contato, quando a ação envia. */
  texto?: string
}): Resultado {
  const limite = limiteDaAcao(pedido.acao, pedido)
  if (limite.decisao === 'nunca' || !ACOES[pedido.acao].envia) return limite
  if (!pedido.texto?.trim()) return nunca('Mensagem sem texto não sai.')
  if (limite.decisao === 'pode' && falaDeDinheiroOuPromete(pedido.texto)) {
    return { decisao: 'precisa_de_aprovacao', motivo: MOTIVO.precisa_de_aprovacao }
  }
  return limite
}

// Tudo o que dá para saber sem ver o texto.
function limiteDaAcao(acao: string, situacao: Situacao): Resultado {
  const { regrasDaEmpresa, contatoPediuParaParar = false, acoesNestaRodada = 0 } = situacao

  // `hasOwn`, e não `ACOES[acao]`: "constructor" existe em todo objeto e passaria por ação conhecida.
  const daLista = Object.hasOwn(ACOES, acao) ? ACOES[acao] : undefined
  if (!daLista) return nunca('Esta ação não está na lista do que a IA sabe fazer.')
  if (daLista.sempre) return { decisao: daLista.decisao, motivo: MOTIVO[daLista.decisao] }
  // Escrito ao contrário de propósito: se a contagem vier quebrada, a porta fecha.
  if (!(acoesNestaRodada < LIMITE_POR_RODADA)) return nunca(`A rodada chegou ao limite de ${LIMITE_POR_RODADA} ações.`)
  if (daLista.envia && contatoPediuParaParar) return nunca('O contato pediu para não receber mensagens, em canal nenhum.')

  const temRegra = regrasDaEmpresa != null && Object.hasOwn(regrasDaEmpresa, acao)
  const decisao = temRegra ? aMaisPresa(daLista.decisao, lerRegra(regrasDaEmpresa[acao])) : daLista.decisao
  return {
    decisao,
    motivo: decisao === daLista.decisao ? MOTIVO[decisao] : 'A empresa configurou um limite mais apertado para esta ação.',
  }
}

// Sem acento e em minúscula. Some aqui as palavras do seu ramo.
const PEDEM_APROVACAO = [
  /r\s*\$|\breais\b|\d\s*%|por cento|\d,\d{2}\b|\ba vista\b|parcel|\bem \d+\s*x\b|\b\d+\s*x (de \d|sem juros|no cartao)/,
  /\b(fica|sai|faco|fecho)\s+(por |em |a )?\d|\bdeixo (por|em) \d/,
  /\bprecos?\b|\bvalor(es)?\b|\bcust(a|am|ara|o|os|ou)\b|\bcobr/,
  /desconto|\boff\b|\bmetade\b|gratis|gratuit|de graca|por (nossa|minha) conta|cortesia|isent|\bbrindes?\b|\bbonus\b|\bcupo(m|ns)\b/,
  /reembols|devolv\w* (o |seu )?dinheiro/,
  /garant|promet|sem falta|com certeza/,
]

/**
 * Segunda barreira, para o dia em que `responder_contato` for liberada. A IA pode escrever "faço por R$ 150" numa
 * resposta comum, e aí a lista de cima não vê o desconto. Ela erra para o lado de segurar, e mesmo assim não pega tudo.
 */
export function falaDeDinheiroOuPromete(texto: string): boolean {
  const simples = texto.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase()
  return PEDEM_APROVACAO.some((padrao) => padrao.test(simples))
}
