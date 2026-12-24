// Projeto de mentira, com defeitos de propósito. Não copie nada daqui.
'use client'

export function BotaoDeEnvio() {
  const enviar = () =>
    fetch('/api/enviar', {
      method: 'POST',
      headers: { authorization: `Bearer ${process.env.SUPABASE_SECRET_KEY}` }, // defeito: chave-secreta-no-navegador
    })
  return <button onClick={enviar}>Enviar</button>
}
