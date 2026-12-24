// Dinheiro anda em centavos inteiros do começo ao fim: na tela, na conta e no banco (`valor_centavos`).
// Só vira "R$ 19,90" na hora de mostrar.

/**
 * Lê o que a pessoa digitou. Devolve os centavos ou `null` quando não dá para ter certeza.
 *
 * Se vier `null`, pergunte de novo. Trocar por zero é o erro clássico: em muito campo, zero quer dizer
 * "de graça" ou "sem limite". "19.90" também dá `null`: pode ser 19 e 90 ou um milhar digitado pela metade.
 */
export function lerReais(texto: unknown): number | null {
  if (typeof texto !== 'string') return null
  const limpo = texto.trim().replace(/^r\$\s*/i, '')
  const partes = /^(\d{1,3}(?:\.\d{3})+|\d+)(?:,(\d{1,2}))?$/.exec(limpo)
  if (!partes) return null
  const [, reais = '', centavos = ''] = partes
  const total = Number(reais.replaceAll('.', '') + centavos.padEnd(2, '0'))
  return Number.isSafeInteger(total) ? total : null
}

const EM_REAIS = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' })

/** Mostra centavos em reais. A divisão por 100 acontece só aqui, na última hora. */
export function formatarReais(centavos: number): string {
  if (!Number.isSafeInteger(centavos)) throw new TypeError('formatarReais recebe centavos inteiros.')
  return EM_REAIS.format(centavos / 100)
}
