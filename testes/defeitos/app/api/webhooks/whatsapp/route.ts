// Projeto de mentira, com defeitos de propósito. Não copie nada daqui.
// TODO: conferir a assinatura (escrever num comentário que falta não confere nada).

export async function POST(pedido: Request) { // aviso: webhook-sem-assinatura
  const corpo = await pedido.json()
  console.log(corpo.entry?.length)
  return new Response('ok')
}
