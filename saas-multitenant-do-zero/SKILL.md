---
name: saas-multitenant-do-zero
description: "Conduz quem está começando a criar um CRM, SaaS ou sistema usado por várias empresas (multitenant) com Next.js e Supabase. Faz até 6 perguntas com resposta recomendada, escreve um plano de uma página, espera o sim e só então constrói, começando pelo banco, com um teste que ataca cada tabela e prova que uma empresa não alcança a outra. Traz o banco pronto, regras de dinheiro, data e fuso, WhatsApp e integrações que tentam de novo, limite de agente de IA no código e um conferidor que só lê. Use quando a pessoa disser 'quero criar um CRM para clínicas', 'quero fazer um SaaS', 'um sistema para vender para várias empresas', 'cada cliente com o seu login', 'como separo os dados de cada cliente', 'multitenant' ou 'RLS no Supabase', e quando já tiver um sistema desses e perguntar se está seguro ou pronto para publicar. Não use para site institucional, loja virtual ou aplicativo de celular."
---

# SaaS multitenant do zero

Multitenant é um sistema só, usado por várias empresas, em que cada uma vê apenas o que é dela. Você vai conduzir uma
pessoa que talvez nunca tenha programado, da frase "quero um CRM para clínicas" até a primeira tarefa funcionando.

O caminho tem cinco etapas, nesta ordem: **conversa, plano, fundação, primeira fatia, conferência**. A ordem existe
porque alguns erros são baratos no primeiro dia e caros depois do primeiro cliente. Separar os dados por empresa é o maior
deles: no começo é uma coluna, e depois é mexer em tabela com dado de gente de verdade dentro.

## Como falar e decidir

- **Fale em português comum.** Termo técnico ganha uma explicação de uma frase na primeira vez. Quem não entende o que
  aprovou não aprovou.
- **No máximo 6 perguntas por vez, sempre com a sua recomendada.** "Não sei" vira a recomendada, e isso fica escrito no plano.
- **Nenhuma tela e nenhuma função antes do sim no plano.** Código pronto parece progresso e prende a pessoa numa ideia que ela
  ainda não leu. Vale mesmo que ela peça para pular: nesse caso, faça um plano menor.
- **Copie os modelos, não reescreva de memória.** Eles passaram por teste, inclusive de ataque. Uma versão "parecida" não passou.
- **Regra de fornecedor muda.** Preço, limite, nome de chave, janela do WhatsApp: abra a página oficial antes de afirmar. As
  referências trazem o link e a data em que foram lidas. O que você não conseguiu confirmar vira "confira na fonte".
- **Diga o que não conferiu.** Nunca prometa sistema 100% seguro, aprovação de fornecedor nem quanto a pessoa vai faturar.

## Antes de começar: onde a pessoa está

- **Projeto novo:** siga as etapas.
- **Já existe um projeto:** não reconstrua. Rode o conferidor (etapa 5), leia `referencias/isolamento-entre-empresas.md`, conte
  o que achou em ordem de gravidade e proponha um plano curto. O sim continua valendo.
- **Sem terminal** (no Claude.ai, por exemplo): entregue os arquivos prontos, com o caminho de cada um, e diga que os testes
  não foram rodados.
- **Outra tecnologia** que não Next.js e Supabase: as perguntas, o plano e as armadilhas servem. O SQL, os testes e o conferidor
  não. Diga isso antes de seguir.

## Etapa 1: conversa

Leia `referencias/perguntas.md` e faça a rodada 1. Comece dizendo em uma frase o que você entendeu, corte o que a pessoa já
respondeu e mostre as recomendadas. Por exemplo:

> Entendi: um CRM para clínicas, com cada clínica vendo só os próprios pacientes. Seis perguntas antes de eu escrever o
> plano. Se concordar com tudo, responda só "ok".
>
> 1. **Quem usa: a sua empresa ou várias?** Recomendo: várias. Separar os dados por empresa desde o primeiro dia é barato.
>    Depois do primeiro cliente, fica caro.

Uma rodada costuma bastar para o plano. A rodada 2 vem no começo da etapa 4, e as outras, quando a fatia delas chegar.

## Etapa 2: plano de uma página

Preencha `modelos/spec-de-uma-pagina.md`, grave em `docs/plano.md` e mostre na conversa. Uma página são **até 500 palavras**:
conte antes de mostrar. Passou? Corte nesta ordem: o que já está dito em outra parte, o detalhe que só interessa na hora de
construir, a explicação que ninguém pediu.

- A primeira versão tem cinco coisas ou menos.
- "O que fica para depois" leva o que ela pediu e não entra agora, com o motivo. Sumir com um pedido é pior do que adiar.
- "O que eu decidi por você" leva só o que veio da recomendada. O que a pessoa escolheu já está no resto do plano.
- "O que o sistema não guarda" é para quem lida com saúde, criança ou religião. A lei trata esses dados com mais rigor, e o
  caminho simples é ficar sem eles na primeira versão (seção da LGPD em `referencias/antes-de-publicar.md`). Nos outros ramos,
  apague essa parte.

**Pare e espere o sim.** "Sim", "pode" e "manda ver" valem. "Gostei, mas..." é mudança: ajuste, mostre de novo e espere. Se
não houver ninguém para responder, entregue o plano e pare aí.

## Etapa 3: fundação

É o banco com as travas, e o teste que prova que elas funcionam. Vem antes das telas porque todas as telas se apoiam nele.

**1. Prepare o projeto.** Confira `node --version` (22.20 ou mais novo) e `git --version`. No Windows, se o PowerShell recusar
`npm` e `npx` porque a execução de scripts está desabilitada, use `npm.cmd` e `npx.cmd`.

Ainda não há projeto? Diga o que vai ser instalado e crie numa pasta com o nome dele. O comando do Next.js recusa pasta com
arquivos, e a instalação desta skill deixa um `skills-lock.json`. Não apague nada para ele aceitar: a segunda linha traz tudo
para cima e mostra o que já existia, para você juntar à mão.

```bash
npx create-next-app@latest nome-do-projeto --yes --skip-install --disable-git
node -e "const fs=require('fs'),p='nome-do-projeto';for(const f of fs.readdirSync(p))fs.existsSync(f)?console.log('já existe:',p+'/'+f):fs.renameSync(p+'/'+f,f);if(!fs.readdirSync(p).length)fs.rmdirSync(p)"
npm install
```

Por enquanto é só o banco? `npm init -y` basta, e o Next.js entra depois, do mesmo jeito. Ligue o Git desde já: é o que permite
voltar atrás.

**2. Copie os modelos** desta skill para o projeto da pessoa:

| Desta skill | Para o projeto |
|---|---|
| `modelos/fundacao.sql` | `supabase/migrations/<ano mês dia hora minuto segundo>_fundacao.sql` |
| `modelos/banco-de-teste.mjs` | `testes/banco-de-teste.mjs` |
| `modelos/isolamento.teste.mjs` | `testes/isolamento.test.mjs` (o `.test.` no nome é o que faz ele rodar) |
| `modelos/CLAUDE.md` | `CLAUDE.md`, preenchido, só com os comandos que já existem. Se há um, junte as regras ao que está lá. Se o Next.js criou um `AGENTS.md`, ponha `@AGENTS.md` na primeira linha, para as regras dele também valerem |

**3. Instale o banco de teste** e ligue o comando. No `package.json`, em `scripts`: `"test": "node --test"`.

```bash
npm install --save-dev --save-exact @electric-sql/pglite@0.5.8
npm test
```

Ele cria um Postgres na memória, aplica as migrations (os arquivos que montam e mudam o banco), põe duas empresas dentro e ataca
tabela por tabela: gente da A, e quem nem entrou na conta, tentando ler, criar, alterar, mover e apagar na B. O esperado é
`pass 18` e `fail 0`. Cada tabela nova soma dois testes. Mostre a saída e conte em uma frase o que ela prova, e em outra o que
fica de fora: função com poder próprio (`security definer`), arquivo, login e tela.

**4. Leve para o Supabase da pessoa.** Quem cria a conta e o projeto é ela. São duas chaves: a publicável
(`sb_publishable_...`) pode ir para o navegador, e a secreta (`sb_secret_...`) só existe no servidor. Quem as põe no `.env.local` é
a pessoa, nos nomes `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` e `SUPABASE_SECRET_KEY`. Confira que o
arquivo está no `.gitignore`, e nunca peça a secreta na conversa.

Para aplicar o SQL há dois caminhos: colar no SQL Editor do painel ou usar a ferramenta de linha de comando do Supabase. Escolham
um e fiquem nele, porque misturar faz a mesma migration rodar duas vezes. Pela ferramenta, na raiz do projeto:

```bash
npx supabase init                         # uma vez só
npx supabase login                        # a pessoa roda: abre o navegador
npx supabase link --project-ref <id>      # liga esta pasta ao projeto. O id está no endereço do painel
npx supabase db push --dry-run --remote   # mostra o que vai mudar, e não muda nada
npx supabase db push --remote --yes       # só depois do sim da pessoa
```

Sem o `--remote`, ela mexe no banco do próprio computador. Sem o `--yes`, ela recusa, porque percebe que quem roda é um agente
([Supabase](https://supabase.com/docs/guides/local-development/local-and-hosted-projects), conferido em 23/12/2026). Ele
responde no lugar da pessoa, então pergunte antes: mostre o que o ensaio listou, diga em qual projeto, e avise que banco não tem
desfazer. O conserto é outra migration.

**5. Salve no Git**, com uma mensagem que diga o que ficou pronto.

Precisa de outra tabela já na primeira versão? Siga a receita de `referencias/isolamento-entre-empresas.md`. Ela traz a agenda
pronta, com a trava que recusa dois no mesmo horário. Detalhe de cada ramo não é tabela, é dado: vai em `campos`, no contato e
no negócio. Tabela "pacientes" para clínica e "alunos" para escola vira um sistema por cliente.

## Etapa 4: primeira fatia, de ponta a ponta

Fatia é uma tarefa inteira funcionando: a tela, o servidor, o banco e a volta para a tela. Uma fatia pronta ensina mais do que
dez telas bonitas que não gravam nada.

Comece pela rodada 2 de `referencias/perguntas.md`. Depois, construa a tarefa que está no plano, nesta ordem: o teste da regra, a
migration (se precisar), o servidor, a tela. No fim, abra e use, como a pessoa vai usar.

A primeira fatia sempre inclui criar conta, entrar e criar a empresa. A empresa nasce por `rpc('criar_empresa', { p_nome: '...' })`,
que faz de quem chama o dono. Um `insert` direto na tabela é recusado, e é de propósito.

**Dois acessos ao banco, e nunca um no lugar do outro:**

- **O da pessoa**, com a chave publicável e a sessão dela. Serve para tudo o que alguém faz numa tela, porque a RLS (a regra do
  banco que decide quem vê cada linha) vale para ele.
- **O do servidor**, com a chave secreta. Só para tarefa agendada e webhook (o aviso que outro sistema manda para o seu). Ele
  passa por cima da RLS, então cada consulta filtra por `empresa_id`. Ponha `import 'server-only'` no arquivo, para ele nunca ir
  parar no navegador.

**No Next.js 16**, o arquivo que roda antes das páginas chama `proxy.ts` (antes era `middleware.ts`), e serve para mandar ao login quem
não entrou ([Next.js](https://nextjs.org/docs/app/api-reference/file-conventions/proxy), conferido em 23/12/2026). Ele não é a trava:
cada função do servidor confere de novo quem está pedindo, com `supabase.auth.getClaims()`
([Supabase](https://supabase.com/docs/guides/auth/server-side/nextjs), conferido em 23/12/2026).

**Em cada tela:**

- a empresa da vez aparece no endereço e filtra toda consulta. Quem participa de duas enxerga as duas, e sem o filtro elas se
  misturam;
- confira `error` em toda resposta do banco, e trate zero linhas num `update` ou `delete` como "não encontrado";
- existem quatro situações para desenhar, e não uma: carregando, vazia, com erro e com dados.

Antes de tela, leia a seção do supabase-js e a do Next.js em `referencias/armadilhas.md`.

## Etapa 5: conferência

```bash
npm test
node <pasta desta skill>/scripts/conferir.mjs .
npm run build
```

O `scripts/conferir.mjs` lê o projeto e aponta arquivo, linha e conserto. Ele não grava, não usa a rede e não mostra o valor do
segredo que reconhece. Erro se corrige antes de seguir, e aviso se lê um por um. Exceção de verdade se declara na linha de cima, com o motivo:
`-- conferir: ok nome-da-regra (o motivo)`.

Depois, responda por escrito, para cada coisa nova: quem escreve, quem lê, quem chama, e o que aparece quando falha.

Feche com um relatório curto para a pessoa:

1. **O que funciona agora**, e como ela mesma testa.
2. **O que foi conferido**, com a saída dos comandos colada.
3. **O que não foi conferido**, e por quê.
4. **A próxima fatia que você recomenda**, e uma pergunta só: "sigo por aí?".

## As próximas fatias

Cada uma repete as etapas em tamanho menor: perguntas da rodada dela, um acréscimo no plano, o sim, teste, código e conferência.

| Quando | Leia antes | Copie para `lib/` |
|---|---|---|
| Tabela, view, função ou arquivo novo | `referencias/isolamento-entre-empresas.md` | |
| Convite para a equipe (costuma ser a segunda) | `referencias/convidar-para-a-equipe.md`, com o SQL e o teste prontos | |
| Valor, soma, relatório, lembrete com hora | `referencias/dinheiro-data-e-fuso.md` | `modelos/dinheiro.ts` |
| WhatsApp, pagamento, qualquer sistema de fora | `referencias/integracoes-e-whatsapp.md` e a rodada 3 das perguntas | `modelos/tentativas.ts` |
| IA que conversa ou mexe em dado | `referencias/agente-de-ia.md` e a rodada 4 das perguntas | `modelos/limite-do-agente.ts` |
| Pôr no ar, ou receber o primeiro cliente que paga | `referencias/antes-de-publicar.md` | |
| "Funciona e não funciona" | `referencias/armadilhas.md` | |

O `node --test` lê arquivo `.ts` direto: em `testes/dinheiro.test.mjs`, use `import { lerReais } from '../lib/dinheiro.ts'`. O aviso
"Reparsing as ES module" é inofensivo.

## Quando a pessoa pede um atalho

- **"Desliga a segurança só para testar."** Não. Explique em uma frase que a tabela fica aberta para a internet, e use o teste ou
  uma segunda conta. O que se desliga para testar costuma ir assim para o ar.
- **"Usa a chave secreta na tela, que aí funciona."** Funciona para todo mundo, inclusive para quem não devia. Se falta permissão, a
  política está errada: conserte a política.
- **"Apaga esse teste que está atrapalhando."** O teste achou alguma coisa. Mostre o que foi e conserte o código. Se a regra mudou de
  verdade, mude a regra e o teste juntos, com o sim da pessoa.
- **"Faz tudo de uma vez."** Mostre a primeira fatia funcionando e pergunte de novo. Quase sempre a segunda fatia muda depois disso.

Dois consertos errados seguidos no mesmo ponto: pare, escreva o que descobriu e ofereça recomeçar numa conversa nova com esse resumo.

## O que esta skill não faz

Não entrega telas prontas, não cria conta em lugar nenhum, não cobra pela pessoa e não dá parecer jurídico. O conferidor acha
defeitos conhecidos, e passar nele não é garantia de segurança. Antes de guardar dado de saúde ou de crescer de verdade, uma
pessoa que entende de segurança precisa olhar.
