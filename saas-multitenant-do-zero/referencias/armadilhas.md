# Armadilhas

Vai mexer no banco, na tela ou numa integração? Passe antes pela seção dela. A lista inteira serve para quando algo
"funciona e não funciona": quase tudo aqui passa no teste rápido, não dá erro na tela e só aparece com cliente usando.

## Ponta a ponta: a peça que falta

Em projeto feito com IA, cada pedaço costuma estar certo. O que falta é a ligação entre eles.

- **Coluna que a tela lê e ninguém preenche.** A tela mostra zero ou traço para sempre, e parece que não houve movimento.
- **Fila que ninguém esvazia.** A mensagem entra, a tela diz "na fila", e a tarefa agendada nunca foi ligada.
- **Função sem botão, ou botão sem função.** Existe no código, tem teste, e nenhum caminho da tela chega nela.
- **Opção que salva e não muda nada.** A configuração vai para o banco, e quem deveria ler usa um valor fixo.
- **Situação de onde ninguém sai.** "Processando" precisa de prazo e de alguém que trate quem ficou preso.

Para cada coisa nova, responda quatro perguntas: quem escreve, quem lê, quem chama, e o que aparece quando falha.

## Banco

- **Migration publicada não se edita.** Quem já rodou não roda de novo, e o seu banco e o de produção ficam diferentes sem
  ninguém ver. Conserto é arquivo novo, com a data de agora no nome: com data antiga, ele pode ser pulado.
- **`revoke ... from public` não fecha tudo.** Ele não tira a permissão dada direto a `anon` ou `authenticated`. Tire dos
  três, e dê de volta só o que precisa.
- **Tabela nova no Supabase nasce fechada para a API.** Sem `grant`, ela responde erro 42501. Pelo calendário deles, vale desde
  30/05/2026 para projeto novo e desde 30/10/2026 para todos. A tabela que já existia manteve o que tinha: em projeto antigo,
  ela pode estar aberta, então confira. Função não mudou: o Postgres a deixa aberta para todos até o `revoke`
  ([Supabase](https://supabase.com/changelog/45329-breaking-change-tables-not-exposed-to-data-and-graphql-api-automatically),
  conferido em 23/12/2026).
- **`create or replace function` com outros parâmetros cria uma segunda função** com o mesmo nome, e a antiga continua lá,
  aberta. Apague a antiga, crie de novo e refaça `revoke` e `grant`.
- **Gatilho roda com o poder de quem mexeu na linha.** Se ele grava numa tabela que a pessoa não alcança, a gravação dela
  falha junto, com um erro que não parece ter relação.
- **`if new is not null` mente no gatilho:** dá falso quando qualquer coluna está vazia. Para saber se é criação ou
  exclusão, use `tg_op`.
- **`on delete cascade` apaga em silêncio.** Antes de usar, pergunte o que a pessoa acha que está apagando. Quem apaga um
  contato espera perder a conversa, e não a venda do mês.
- **Contato apagado leva junto o pedido de parar.** O `nao_enviar_desde` mora no contato. Se ele for apagado e voltar numa
  importação, volta recebendo. Antes de oferecer apagar ou importar, guarde à parte só o número de quem pediu para parar, e
  confira cada contato que entra.
- **Lista sem `order by` muda de ordem sozinha.** Hoje vem certa, amanhã não. Desempate pelo `id`.
- **Gravadas juntas, duas mensagens têm a mesma hora.** O `id` é sorteado, então desempatar por ele inverte a conversa. Em fila e
  em conversa, use uma coluna que o banco numera, como a `ordem` da `fila_de_envio`.
- **Mudar tabela em uso trava quem está usando.** Comece a migration com `set lock_timeout = '5s'`: ela desiste e você tenta
  de novo, em vez de parar o sistema.

## supabase-js (a biblioteca que fala com o Supabase)

- **O erro não estoura, ele vem em `error`.** Quem não confere mostra "salvo!" para o que não salvou.
- **Sem `await`, o pedido nem sai.** Não há erro nem aviso.
- **Mexer no que não é seu devolve sucesso e zero linhas.** Peça `.select()` depois do `update` e do `delete`, e confira.
- **A resposta para em 1.000 linhas e não avisa.** Para contar, use `select('*', { count: 'exact', head: true })`. Para listar,
  pagine sempre.
- **`.range()` sem `.order()`** repete umas linhas e pula outras.
- **`.order('criado_em').limit(20)` traz as 20 mais velhas.** Para as últimas, `{ ascending: false }`.
- **Filtrar por tabela relacionada não corta a lista:** só esvazia a parte relacionada. Para cortar, use `!inner`.
- **Texto da pessoa dentro de `.or()` vira parte do filtro.** Uma vírgula digitada na busca muda a consulta. Faça a busca numa
  função do banco, com o texto como parâmetro.
- **Campo `undefined` some do pedido.** A coluna não é tocada. Para esvaziar, mande `null`.
- **Gravar `campos` troca o objeto inteiro.** Duas pessoas editando ao mesmo tempo, a segunda apaga o que a primeira pôs.
  Junte no banco, com `campos || novo`.

## Next.js

- **O arquivo que roda antes das páginas mudou de nome.** Desde a versão 16 é `proxy.ts`, e `middleware.ts` é o nome antigo
  ([Next.js](https://nextjs.org/docs/app/api-reference/file-conventions/proxy), conferido em 23/12/2026). Ele serve para mandar
  ao login quem não entrou. Não é a trava.
- **Server Action é um endereço aberto.** Server Action é a função do servidor que a tela chama. Qualquer pessoa pode chamá-la
  sem passar pela tela, então ela mesma confere quem pediu e o que veio
  ([Next.js](https://nextjs.org/docs/app/guides/data-security), conferido em 23/12/2026).
- **Código do servidor escorrega para o navegador** com um `import`. Ponha `import 'server-only'` no arquivo que usa a chave
  secreta, e a construção quebra em vez de vazar.
- **Página de quem está logado não se guarda para o próximo.** Cache é a cópia pronta que o servidor reaproveita. Se a cópia
  tem dado de uma empresa, a próxima pessoa recebe.
- **Voltar para "a página de antes" depois do login:** aceite só caminho que começa com uma barra, e não com duas. Senão o seu
  login leva a pessoa para um site falso.

## Segurança

- **Abrir um link que só vale uma vez não pode gastá-lo.** Antivírus e prévia de mensagem visitam o endereço antes da pessoa. A
  página mostra um botão, e só o clique no botão conta.
- **A política cuida da linha, não da coluna.** Quem pode alterar a linha altera qualquer coluna liberada. Coluna que só o
  servidor muda fica fora do `grant`, como na `fila_de_envio`.
- **Arquivo que veio de fora é baixado, nunca aberto** no seu domínio. Um HTML enviado como "comprovante" roda como se fosse
  página sua.
- **Mensagem de erro não conta segredo.** "Este e-mail já é cliente de outra empresa" é um vazamento.
- **Registro de erro não guarda** senha, chave, telefone nem conversa.

## Testes

- **Teste que passa sem a defesa não prova nada.** Numa cópia da pasta, apague a linha que protege, rode `npm test` e veja
  se ele reprova falando dela.
- **Confira o motivo da recusa.** Um `insert` que falha por falta de coluna parece segurança funcionando. Recusa de permissão
  tem o código 42501.
- **Teste que depende da hora trava o relógio** e roda em UTC. Senão ele reprova só à noite, ou só no fim do mês.
- **Quando o teste reprova, o suspeito é o código.** Mudar o teste para passar apaga o alarme e deixa o fogo.

## Construindo com IA

- **Uma fatia por vez, rodando.** Dez telas prontas que ninguém abriu são dez telas por fazer.
- **"Pronto" vem com a saída do comando colada.** Sem ela, é palpite.
- **Salve no Git a cada coisa que funciona.** É o que permite voltar quando a próxima mudança estragar.
- **Dois consertos errados seguidos no mesmo ponto:** pare, escreva o que aprendeu e comece uma conversa nova. Insistir na
  mesma conversa repete o mesmo engano.
- **Conserto que desliga a RLS, apaga o teste ou usa a chave secreta na tela não é conserto.** É o defeito com outro nome.
- **Não cole chave secreta na conversa.** Ela vai no `.env.local`, e a IA só precisa saber o nome da variável.
