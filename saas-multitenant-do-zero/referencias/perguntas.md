# Perguntas

Leia antes da primeira conversa e de novo antes de cada fatia que muda o risco: integração, WhatsApp, agente
de IA. São quatro rodadas, e ninguém precisa responder todas no primeiro dia.

## Como perguntar

- **No máximo 6 por vez.** Com mais do que isso a pessoa desiste ou responde sem ler.
- **Sempre com a recomendada.** Quem está começando não sabe como é uma boa resposta, e a recomendada mostra.
  Diga que um "ok" aceita todas.
- **"Não sei" é resposta.** Vira a recomendada e entra no plano marcada como "recomendada", para a pessoa poder
  mudar depois sabendo que não foi ela quem escolheu.
- **Não pergunte o que já foi dito.** Quem escreveu "CRM para clínicas" já contou o ramo. Repita em uma frase o
  que você entendeu e siga.
- **Não pergunte o que a pessoa não tem como saber:** nome de tabela, índice, formato de chave. Decida e escreva
  no plano, em português comum.
- **Resposta diferente da recomendada vence.** Diga em uma frase o que ela custa, e faça como a pessoa quer.
- **Termo técnico se explica em uma frase** na primeira vez que aparece.
- Se você tiver uma ferramenta de perguntas com opções, use, com a recomendada em primeiro lugar. Se ela aceitar
  menos perguntas por vez, divida.

"Muda no projeto" é para você, não para ler em voz alta.

## Rodada 1: antes do plano

1. **Quem usa: a sua empresa ou várias?**
   - Recomendada: Várias. Separar os dados por empresa desde o primeiro dia é barato. Depois do primeiro cliente, fica caro.
   - Muda no projeto: quase nada. Se for só uma, use a mesma fundação com uma empresa cadastrada.
2. **Quem pode ver e mexer em quê?**
   - Recomendada: Três papéis: dono, gestor e atendente. O banco confere o papel, não a tela.
   - Muda no projeto: a tabela `PODE`, em `banco-de-teste.mjs`, e as políticas de cada tabela.
3. **Como você vai cobrar?**
   - Recomendada: Mensalidade fixa por empresa. Cobrança por usuário entra quando alguém pedir.
   - Muda no projeto: nada na fundação. No começo dá para cobrar por fora; a cobrança dentro do sistema é uma
     fatia própria, com webhook e conferência.
4. **O que a IA pode decidir sozinha?**
   - Recomendada: Só o que dá para desfazer. Desconto, preço e promessa esperam uma pessoa aprovar.
   - Muda no projeto: a lista de `limite-do-agente.ts`. Se não vai ter IA agora, anote a resposta e siga.
5. **Qual é a primeira tarefa que alguém vai fazer aqui, do começo ao fim?**
   - Recomendada: Cadastrar um contato, abrir um negócio para ele e marcar como ganho ou perdido.
   - Muda no projeto: esta é a primeira fatia. Tudo o que não serve a ela espera.
6. **Precisa de WhatsApp já na primeira versão?**
   - Recomendada: Não. Primeiro o cadastro e os negócios funcionando. O WhatsApp entra em seguida, pela API oficial.
   - Muda no projeto: o cadastro na Meta não anda no ritmo de vocês. Quem precisa dele logo começa o pedido no
     primeiro dia e constrói o resto enquanto espera.

## Rodada 2: depois do sim, antes das telas

1. **Como vocês chamam o contato e o negócio no dia a dia?**
   - Recomendada: Do jeito que a equipe já fala: paciente e tratamento, cliente e serviço. Muda na tela, não no banco.
   - Muda no projeto: só o texto das telas. Tabela por ramo de negócio vira um sistema por cliente.
2. **Que informações do seu ramo a equipe olha todo dia?**
   - Recomendada: As três mais usadas, guardadas no campo livre do contato. As outras entram quando fizerem falta.
   - Muda no projeto: chaves em `contatos.campos`. Vira coluna só o que precisa de filtro, soma ou obrigação.
3. **Vai guardar dado de saúde, religião, biometria ou outro dado sensível?**
   - Recomendada: Não, na primeira versão. Guarde o contato, o combinado e o horário. Prontuário fica no sistema próprio.
   - Muda no projeto: muito. A lei trata esses dados com mais rigor. Veja a seção da LGPD em `antes-de-publicar.md`.
4. **Quem atende vê todos os contatos da empresa ou só os dele?**
   - Recomendada: Todos os da empresa. Separar por pessoa complica férias, troca de equipe e relatório.
   - Muda no projeto: separar por pessoa é outra política em cada tabela, com teste próprio.
5. **De onde vêm os contatos que você já tem?**
   - Recomendada: De uma planilha, importada uma vez, primeiro numa empresa de mentira.
   - Muda no projeto: telefone vira só números com o código do país, e linha repetida não duplica contato.
6. **Em que fuso horário ficam as empresas que vão usar?**
   - Recomendada: Horário de Brasília, guardado no cadastro de cada empresa, para mudar sem mexer no código.
   - Muda no projeto: `empresas.fuso`. É ele que diz quando começa o "hoje" e o "este mês".

## Rodada 3: antes de ligar o WhatsApp ou outro sistema

1. **Que número de WhatsApp o sistema vai usar?**
   - Recomendada: Um número só para o sistema. Se algo der errado no começo, o número que os clientes já conhecem não para.
   - Muda no projeto: a tabela que diz de qual empresa é cada número.
2. **Quem aceitou receber mensagem, e onde isso está escrito?**
   - Recomendada: Só escreva para quem chamou primeiro ou marcou que aceita, com a data guardada.
   - Muda no projeto: a data e a origem do aceite no contato. É regra do WhatsApp, não capricho.
3. **O que o sistema manda sozinho?**
   - Recomendada: Resposta a quem chamou e lembrete que a pessoa espera. Campanha para muita gente fica para depois.
   - Muda no projeto: a `chave_unica` de cada tipo de mensagem, que impede a repetida.
4. **O que a tela mostra quando o outro sistema está fora do ar?**
   - Recomendada: "Na fila", e não "enviado". A mensagem espera e tenta de novo sozinha.
   - Muda no projeto: a tela lê `fila_de_envio.estado` em vez de supor que deu certo.
5. **Quem é avisado quando algo para?**
   - Recomendada: O dono, por e-mail, e uma tela com o que falhou e o que ficou incerto.
   - Muda no projeto: a tarefa agendada que olha a fila também avisa.

## Rodada 4: antes de ligar um agente de IA

1. **O que o agente faz na primeira semana?**
   - Recomendada: Prepara a resposta, e uma pessoa envia. Ele passa a enviar sozinho depois que vocês lerem o que ele escreve.
   - Muda no projeto: `responder_contato` começa em `precisa_de_aprovacao`.
2. **Quando ele chama uma pessoa?**
   - Recomendada: Quando pedirem, quando for reclamação, saúde ou dinheiro, e quando ele não souber.
   - Muda no projeto: a passagem para uma pessoa e, tão importante quanto, a volta.
3. **De onde ele tira as respostas?**
   - Recomendada: De um texto que vocês escreveram e aprovaram. O que não estiver lá, ele diz que vai confirmar.
   - Muda no projeto: o texto é por empresa, guardado no banco, e passa pela mesma RLS de tudo.
4. **Quanto ele pode gastar por mês?**
   - Recomendada: Um teto por empresa. Ao chegar nele, o agente para e avisa o dono.
   - Muda no projeto: o gasto se soma no banco antes de cada chamada, não na fatura do fim do mês.
5. **Quem lê o que ele disse?**
   - Recomendada: O gestor. Todas as conversas na primeira semana, uma amostra depois.
   - Muda no projeto: cada resposta guarda o que a IA leu, o que decidiu e quem aprovou.
