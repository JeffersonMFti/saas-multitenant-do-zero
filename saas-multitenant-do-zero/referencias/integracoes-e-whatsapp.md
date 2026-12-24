# Integrações e WhatsApp

Leia antes de ligar qualquer sistema de fora: WhatsApp, pagamento, agenda, planilha.

Todo sistema de fora cai, demora e se repete. O que separa uma integração boa de uma ruim é o que acontece nessas
horas, e quase tudo já está pronto na `fundacao.sql` e em `modelos/tentativas.ts`.

## Receber avisos: o webhook

Webhook é o aviso que outro sistema manda para o seu: "chegou mensagem", "o pagamento caiu". É um endereço aberto na
internet, e qualquer pessoa pode chamar. A ordem importa:

1. **Leia o corpo como texto** (`await pedido.text()`). A assinatura é feita sobre o texto exato que chegou.
2. **Confira a assinatura.** Não bateu, responda 401 e não faça mais nada.
3. **Descubra a empresa** por algo que o fornecedor manda e você cadastrou, como o número que recebeu a mensagem. Nunca
   por um parâmetro no endereço nem pelo telefone de quem escreveu: os dois são escolhidos por quem chama.
4. **Guarde com `registrar_evento`** e responda 200. Não conseguiu guardar? Responda 500, para o fornecedor mandar de novo.
5. **O trabalho vem depois.** Uma tarefa agendada chama `pegar_eventos`, resolve cada um e chama `concluir_evento`.
   Trabalhar antes de responder faz o fornecedor cansar de esperar e mandar o mesmo aviso outra vez. O lote inteiro precisa
   terminar em menos de 5 minutos: depois disso o banco entende que a tarefa caiu e entrega os mesmos avisos a outra.

```ts
import { createHmac, timingSafeEqual } from 'node:crypto'

/** `corpo` é o texto cru do pedido, antes de qualquer JSON.parse. Vale para o WhatsApp (`x-hub-signature-256`). */
export function assinaturaConfere(corpo: string, cabecalho: string | null, segredo: string | undefined): boolean {
  if (!cabecalho || !segredo) return false // segredo que ninguém configurou fecha a porta
  const esperada = Buffer.from('sha256=' + createHmac('sha256', segredo).update(corpo).digest('hex'))
  const recebida = Buffer.from(cabecalho)
  return recebida.length === esperada.length && timingSafeEqual(recebida, esperada)
}
```

O que engana:

- **Um pedido traz vários avisos.** Percorra todos. Quem lê só o primeiro perde mensagem no dia movimentado.
- **O mesmo aviso chega de novo**, e é normal. `registrar_evento` devolve `false` na segunda vez. O `id_externo` precisa
  separar avisos diferentes: no WhatsApp, "entregue" e "lida" trazem o mesmo id de mensagem, então use `<id>:<situação>`.
- **Os avisos chegam fora de ordem.** "Entregue" pode vir depois de "lida". A situação só avança, nunca volta.
- **O aviso diz qual registro olhar, não o que é verdade.** Antes de marcar um pagamento como pago, pergunte ao
  fornecedor a situação dele.
- **Número que ninguém cadastrou:** responda 200 e anote. Pedir para reenviar não resolve.

## Mandar: a fila

Mandar direto da tela parece mais simples, e falha no primeiro dia em que o outro lado cai: a pessoa clica de novo e a
mensagem sai duas vezes. O caminho é outro:

1. A tela, a automação e a IA escrevem na `fila_de_envio`, sempre com a `chave_unica`, que diz **qual** mensagem é
   aquela: `lembrete:<id do agendamento>`. Para mensagem escrita à mão, gere a chave ao abrir a caixa de texto, e não
   no clique. Assim o clique duplo repete a chave, e o banco recusa a segunda.
2. Uma tarefa agendada, no servidor, chama `mandarLote`. O banco entrega cada mensagem a uma tarefa só, em rodízio entre as
   empresas, e já cancela as de quem pediu para parar.
3. `decidirTentativa` diz o que fazer com cada resposta, e o banco anota.

```ts
import type { SupabaseClient } from '@supabase/supabase-js'
import { contaRecusada, decidirTentativa, lerErroDeRede, type Decisao, type Resposta } from './tentativas.ts'

type Envio = { id: string; empresa_id: string; contato_id: string; canal: string; texto: string; tentativas: number }
type Saida = { resposta: Resposta; idNoProvedor?: string }
type Mandar = (envio: Envio) => Promise<Saida>

/** Uma batida da fila. `banco` usa a chave secreta, por isso isto só roda no servidor. */
export async function mandarLote(banco: SupabaseClient, mandar: Mandar) {
  const { data, error } = await banco.rpc('pegar_lote_de_envio', { p_limite: 20 })
  if (error) throw error
  const contasRecusadas = new Set<string>()

  // Cada mensagem é um caso: a do lado pode ser de outra empresa, e o problema de uma não segura as outras.
  for (const envio of data as Envio[]) {
    let saida: Saida
    try {
      saida = await mandar(envio)
    } catch (erro) {
      saida = { resposta: lerErroDeRede(erro) }
      console.error('Erro ao mandar', envio.id, erro instanceof Error ? erro.message : '')
    }
    if (contaRecusada(saida.resposta)) contasRecusadas.add(envio.empresa_id)
    const decisao = decidirTentativa({ resposta: saida.resposta, tentativa: envio.tentativas, agora: new Date(), sorteio: Math.random() })
    await anotar(banco, envio.id, decisao, saida.idNoProvedor)
  }
  return { contasRecusadas: [...contasRecusadas] } // avise quem cuida destas empresas
}

async function anotar(banco: SupabaseClient, id: string, decisao: Decisao, idNoProvedor?: string) {
  const { error } = await banco.rpc('registrar_resultado_do_envio', {
    p_id: id,
    p_resultado: decisao.resultado,
    p_id_no_provedor: idNoProvedor ?? null,
    p_erro: 'motivo' in decisao ? decisao.motivo : null,
    p_quando: 'quando' in decisao ? decisao.quando.toISOString() : null,
  })
  // Se não anotou, o envio vira "incerto" em 10 minutos. É o certo: a mensagem pode ter saído.
  if (error) console.error('Não anotei o resultado do envio', id, error.message)
}
```

- **Tempo esgotado é dúvida, não falha.** A mensagem pode ter saído. Ela vira `incerto`, e uma pessoa confere antes de
  mandar outra. Mostre assim na tela: "Talvez tenha chegado. Olhe a conversa antes de mandar outra".
- **Todo pedido tem prazo** (`AbortSignal.timeout(15_000)`). Vinte envios de 15 segundos cabem nos 10 minutos que o banco
  espera. Se mudar um dos números, refaça a conta, também com o tempo máximo de uma função na sua hospedagem.
- **Conta recusada se avisa.** `contasRecusadas` traz as empresas com chave vencida, permissão que falta ou pagamento em
  aberto. As mensagens delas esperam 15 minutos por vez e, na oitava recusa, quase duas horas depois, param em `falhou`. As
  das outras seguem.
- **Leia as chaves antes de chamar `mandarLote`.** Se faltar uma configuração e o erro vier no meio, a mensagem que nem saiu
  vira `incerto`, e alguém vai conferir uma por uma à toa.
- **O `.ts` no fim do `import`** deixa o `node --test` ler o arquivo direto. Para o Next.js aceitar também, ponha
  `"allowImportingTsExtensions": true` em `compilerOptions`, no `tsconfig.json`.

## Quem chama a tarefa: o agendador

Cron é o nome da tarefa que roda sozinha de tempos em tempos. Se ela tem endereço na internet, proteja-o com um segredo
(`CRON_SECRET`, no cabeçalho `Authorization`), senão qualquer um manda a sua fila rodar. Em todo agendador, uma batida pode
falhar ou vir repetida, e a fila aguenta as duas.

- **Vercel Schedules**, ainda em beta: chama um endereço seu, com o `CRON_SECRET`, ou uma função sem endereço, que ninguém de
  fora alcança ([Vercel](https://vercel.com/docs/schedules/handle-runs)). No Pro, até uma vez por minuto. No plano gratuito, uma
  vez a cada 15 minutos e no máximo 5.000 execuções por mês, somando tudo
  ([limites](https://vercel.com/docs/schedules/limits), conferido em 23/12/2026). Duas tarefas nesse ritmo passam do teto antes
  de o mês acabar, e a fila para sem avisar. Faça uma só, que resolve os avisos e depois manda a fila. O recurso antigo,
  Cron Jobs (`crons` no `vercel.json`), a Vercel já chama de legado, e no plano gratuito ele roda só uma vez por dia.
- **Supabase Cron:** roda dentro do banco, de segundo em segundo se precisar, e consegue chamar um endereço seu
  ([Supabase](https://supabase.com/docs/guides/cron), conferido em 23/12/2026).

## WhatsApp: as regras que mudam o desenho

Todas conferidas em 23/12/2026, nas páginas abaixo. **Elas mudam: abra a fonte antes de construir.**

- **Só pela API oficial.** Ligar a conta a um aplicativo não oficial viola os termos e pode levar a bloqueio temporário ou
  permanente do número ([WhatsApp](https://faq.whatsapp.com/1217634902127718)).
- **Vender para várias empresas pede cadastro.** Quem faz o sistema vira "Tech Provider": aplicativo na Meta, empresa
  verificada e análise do aplicativo, com vídeo do uso, para `whatsapp_business_messaging` e `whatsapp_business_management`. A
  página não diz o prazo, então comece antes de precisar
  ([Meta](https://developers.facebook.com/documentation/business-messaging/whatsapp/solution-providers/get-started-for-tech-providers)).
- **Cada empresa cliente paga a Meta direto**, com o cartão dela, por mensagem entregue
  ([Meta](https://developers.facebook.com/documentation/business-messaging/whatsapp/solution-providers/overview/)). Avise isso
  na venda, e veja a [tabela de preços](https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing) antes
  de fechar a sua mensalidade.
- **Janela de 24 horas.** Ela abre quando a pessoa escreve ou liga, e recomeça a cada mensagem dela. Fora da janela só sai
  modelo aprovado antes pela Meta
  ([Meta](https://developers.facebook.com/documentation/business-messaging/whatsapp/messages/send-messages)). A tela
  precisa mostrar se a janela está aberta, e o lembrete de amanhã precisa de modelo aprovado.
- **Aceite e saída.** Só escreva para quem aceitou, respeite o pedido de parar, e deixe claro como falar com uma pessoa
  quando a resposta é automática ([política](https://whatsappbusiness.com/pt-br/policy/)).
- **Aceita não é entregue.** A resposta do envio só diz que a Meta aceitou o pedido. "Entregue", "lida" e "falhou" chegam
  depois, por webhook. Guarde isso em outra coluna, criada na fatia do WhatsApp.
- **O erro se lê pelo código**, e não pelo status HTTP nem pelo texto
  ([Meta](https://developers.facebook.com/documentation/business-messaging/whatsapp/support/error-codes)). A função está logo
  abaixo. Anote o código e o `fbtrace_id` do erro: é o que o suporte da Meta pede.
- **O incerto se resolve sozinho** se você mandar o id do envio em `biz_opaque_callback_data`: ele volta no aviso de situação
  ([Meta](https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/reference/messages/status)), e
  aí é só chamar `registrar_resultado_do_envio`. O mesmo aviso tira da fila a mensagem que deu erro, ia sair de novo e já
  tinha saído.
- **Aviso repetido por até 7 dias.** Se o seu endereço não responde 200, a Meta insiste, cada vez mais espaçado
  ([Meta](https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/overview)).
- **A mensagem pode chegar sem o telefone da pessoa.** Quem usa nome de usuário aparece com um identificador próprio
  (`user_id`), desde abril de 2026
  ([Meta](https://developers.facebook.com/documentation/business-messaging/whatsapp/business-scoped-user-ids)). Guarde os dois
  no contato, cada um único por empresa, e não descarte mensagem sem telefone.

```ts
import type { Resposta } from './tentativas.ts'

// Chave, permissão, bloqueio, pagamento ou o número de quem manda. De 200 a 299 também.
const DA_CONTA = new Set([0, 3, 10, 33, 190, 368, 131005, 131031, 131037, 131042, 131045, 133010])
const DEMAIS = new Set([4, 80007, 130429, 131048, 131056, 131064]) // mensagens demais em pouco tempo
const PASSA = new Set([2, 131000, 131016, 131057, 133004, 2494100]) // a Meta está com problema ou em manutenção

/** Traduz a resposta do WhatsApp para o que `decidirTentativa` entende. `corpo` é o JSON que veio. */
export function lerRespostaDaMeta(status: number, corpo: unknown, tentarDepoisDe?: string | null): Resposta {
  const codigo = (corpo as { error?: { code?: unknown } | null } | null | undefined)?.error?.code
  if (typeof codigo !== 'number') return { tipo: 'http', status, tentarDepoisDe }
  if (DA_CONTA.has(codigo) || (codigo >= 200 && codigo <= 299)) return { tipo: 'conta-recusada' }
  if (DEMAIS.has(codigo)) return { tipo: 'http', status: 429, tentarDepoisDe }
  if (PASSA.has(codigo)) return { tipo: 'http', status: 503, tentarDepoisDe }
  // O resto é desta mensagem: número que não recebe, janela fechada, campo errado. Repetir não resolve.
  return { tipo: 'http', status: status >= 500 ? status : 400, tentarDepoisDe }
}
```

O que a fatia do WhatsApp acrescenta ao banco:

- pela receita de tabela nova, uma tabela que diz de qual empresa é cada número (`phone_number_id`), única no sistema todo e
  escrita só pelo servidor. Se a empresa pudesse cadastrar o número que quisesse, receberia as mensagens de outra;
- no contato, quando e onde a pessoa aceitou receber. Quem põe mensagem automática na fila confere antes.

```sql
alter table public.contatos
  add column aceitou_em timestamptz,
  add column origem_do_aceite text, -- "ficha assinada", "formulário do site"
  add constraint aceite_com_data_e_origem check ((aceitou_em is null) = (origem_do_aceite is null));
```

## O que testar

Assinatura errada, corpo mexido, aviso repetido, dois avisos no mesmo pedido, "lida" antes de "entregue", número
desconhecido, outro lado fora do ar, tempo esgotado, a conta de uma empresa recusada e a outra boa, clique duplo, e
contato que pediu para parar com mensagem já na fila.
