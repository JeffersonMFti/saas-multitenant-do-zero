# SaaS multitenant do zero: uma skill para o Claude

Uma skill aberta que conduz quem está começando a criar com IA um **CRM ou SaaS usado por várias empresas** (o nome
técnico é *multitenant*), sem cair nos erros que custam caro. Você conta a ideia em português comum, o Claude pergunta o
que falta, escreve um plano de uma página, espera o seu sim e só então constrói. Começa pelo banco de dados, com um teste
que entra como gente de uma empresa e tenta ler, mudar e apagar o que é da outra.

```
você: quero criar um CRM para clínicas. Cada clínica entra com o login dela
      e não pode ver os pacientes das outras.
```

O sistema nasce em **Next.js** (as telas e o servidor) com **Supabase** (o banco de dados e o login).

---

## Instalar

### No Claude Code (recomendado)

É onde a skill rende mais: o Claude cria os arquivos e roda os testes no seu computador. São três programas, instalados uma
vez só:

- **Claude Code**, no terminal ou na aba **Code** do aplicativo do Claude
  ([como instalar](https://code.claude.com/docs/pt/setup)). Ele pede um plano pago do Claude, ou uma conta que cobra pelo uso.
- **Node**, o programa que roda JavaScript fora do navegador. Em [nodejs.org](https://nodejs.org), baixe a versão LTS. Se você já
  tem, `node --version` precisa mostrar 22.20 ou mais.
- **Git**, que baixa a skill e guarda cada versão do seu projeto ([git-scm.com](https://git-scm.com/downloads)).

Depois, para cada projeto:

1. Crie uma pasta vazia.
2. Abra o terminal nela. No Windows, entre na pasta, clique na barra de endereço, digite `cmd` por cima do que estiver lá e aperte
   Enter. No Mac, abra a pasta no Finder, ligue **Visualizar** > **Mostrar Barra de Caminho**, segure Control, clique no nome da
   pasta nessa barra e escolha **Abrir no Terminal**.
3. Cole este comando e aperte Enter. Se ele perguntar se pode baixar o instalador, responda `y`.

   ```bash
   npx skills add JeffersonMFti/saas-multitenant-do-zero -a claude-code -y
   ```

4. Abra o Claude Code nessa mesma pasta e escreva o seu pedido. No terminal, é só digitar `claude`. No aplicativo, abra a aba
   **Code** e escolha essa pasta antes de escrever: em outra, ele não conhece a skill.

O Windows avisou que a execução de scripts foi desabilitada? Você está no PowerShell: troque `npx` por `npx.cmd` e, daqui em
diante, `npm` por `npm.cmd`. A skill vale só nessa pasta: para valer em todas, acrescente `-g` ao comando.

### Copiando à mão, sem o Git

1. Baixe este repositório (botão verde **Code**, depois **Download ZIP**) e descompacte.
2. Crie e abra a pasta das skills com o comando do seu sistema. No Windows, abra o **PowerShell** pelo menu Iniciar e cole:

   ```powershell
   New-Item -ItemType Directory -Force "$HOME\.claude\skills" | Invoke-Item
   ```

   No Mac, no Terminal:

   ```bash
   mkdir -p ~/.claude/skills && open ~/.claude/skills
   ```

3. Arraste para ela **só a pasta de dentro**, `saas-multitenant-do-zero/`, a que tem o `SKILL.md`. Assim a skill vale em todos os
   seus projetos. O Claude Code estava aberto? Feche e abra de novo.

### No Claude.ai e no aplicativo do Claude

Aqui você sai com o plano e os arquivos prontos, e os testes ficam para depois.

1. Baixe este repositório (botão verde **Code**, depois **Download ZIP**) e descompacte.
2. Compacte num `.zip` **só a pasta de dentro**, `saas-multitenant-do-zero/`, a que tem o `SKILL.md`.
3. Abra **Plugins** no menu lateral ([claude.ai/plugins](https://claude.ai/plugins)), toque em **Adicionar** (em inglês,
   **Add**), depois em **Fazer upload do plugin** (**Upload plugin**), e envie o `.zip`.

Se o seu menu ainda mostra **Personalizar** (**Customize**), o caminho é **Personalizar** > **Habilidades** > **+** > **Criar
habilidade** > **Fazer upload de uma habilidade**. Nos dois casos, a opção de executar código precisa estar ligada nas
configurações, em **Recursos** ou **Capacidades** (**Capabilities**). Ela se chama **Execução de código e criação de arquivos**,
ou **Criar e editar arquivos** no menu novo. Vale em todos os planos, inclusive o gratuito
([ajuda do Claude](https://support.claude.com/pt/articles/12512180-usar-habilidades-no-claude), conferida em 23/12/2026).

## Três pedidos para começar

A skill é chamada sozinha quando o pedido combina com ela, ou pelo nome: `/saas-multitenant-do-zero`.

```
quero criar um CRM para clínicas, e cada clínica só pode ver os próprios pacientes
```

```
quero vender um sistema de agendamento para barbearias, com mensalidade
```

```
já tenho um sistema feito com IA, com vários clientes usando.
confere se um consegue ver os dados do outro?
```

## O que acontece depois do pedido

1. **Conversa.** Até 6 perguntas por vez, cada uma com a resposta que o Claude recomenda. "Não sei" vale: vira a recomendada.
2. **Plano.** Uma página: para quem é, quem pode o quê, o que entra agora, o que fica para depois.
3. **O seu sim.** Nenhuma tela é feita antes dele.
4. **Fundação.** O banco com cada empresa separada, e o teste que ataca essa separação, tabela por tabela.
5. **A primeira tarefa inteira**, da tela ao banco e de volta. Depois a próxima, uma por vez.
6. **Conferência.** Um relatório com o que foi conferido, com a saída dos comandos, e o que não foi.

## O que tem aqui

```
saas-multitenant-do-zero/
  SKILL.md                          as cinco etapas e as regras
  referencias/
    perguntas.md                    o que perguntar em cada fase, com a resposta recomendada
    isolamento-entre-empresas.md    como uma empresa não vê a outra, e a receita de tabela nova
    convidar-para-a-equipe.md       o convite pronto, com o teste que tenta entrar sem ser chamado
    dinheiro-data-e-fuso.md         centavos, "hoje" e "este mês" no relógio de cada empresa
    integracoes-e-whatsapp.md       receber avisos, mandar mensagem e tentar de novo sem repetir
    agente-de-ia.md                 o que a IA pode sozinha, o que espera uma pessoa
    antes-de-publicar.md            chaves, login, cópia de segurança, LGPD
    armadilhas.md                   o que passa no teste rápido e quebra com cliente
  modelos/
    spec-de-uma-pagina.md           o plano
    CLAUDE.md                       as regras que ficam no seu projeto
    fundacao.sql                    empresas, papéis, contatos, negócios, avisos recebidos e fila de envio
    banco-de-teste.mjs              um Postgres na memória que imita o Supabase
    isolamento.teste.mjs            a prova de que a empresa A não alcança a B
    dinheiro.ts                     lê e mostra reais, em centavos inteiros
    tentativas.ts                   tentar de novo, desistir ou chamar alguém
    limite-do-agente.ts             o limite da IA, em código
  scripts/
    conferir.mjs                    procura defeitos num projeto pronto, só lendo
```

## O conferidor funciona sozinho

Ele não precisa do Claude nem de instalação, só do Node 20 ou mais novo. Lê um projeto Next.js e Supabase e aponta o arquivo, a
linha e o conserto. Não grava nada, não usa a rede e não mostra o valor das chaves que reconhece.

```bash
node saas-multitenant-do-zero/scripts/conferir.mjs ../meu-projeto
```

Um pedaço da saída real, num projeto com defeitos postos de propósito (`testes/defeitos`, neste repositório):

```text
ERRO   chave-secreta-no-navegador  app/painel/botao-de-envio.tsx:8
       SUPABASE_SECRET_KEY é uma chave secreta lida num arquivo "use client", que roda no navegador.
       Como corrigir: Mova esta parte para uma rota ou uma Server Action, que rodam no servidor.

ERRO   dinheiro-quebrado  supabase/migrations/20260101090000_inicio.sql:25
       A coluna valor guarda dinheiro em float, um tipo que arredonda. A soma não fecha.
       Como corrigir: Use bigint e guarde centavos: R$ 19,90 é 1990.

[...]

28 erros e 3 avisos em 7 arquivos lidos.
```

A saída é 0 quando não há erro, 1 quando há e 2 quando o comando foi usado errado, então serve no GitHub Actions. Com `--json`, ele
responde para outro programa ler.

---

## O raciocínio por trás

**Por que o banco vem antes da tela.** Tela se refaz numa tarde. Separar os dados de clientes que já estão misturados é mexer em
dado de gente de verdade, com o sistema no ar. No primeiro dia, a mesma separação é uma coluna.

**Por que quem separa é o banco.** Se a separação mora no código da tela, basta uma consulta esquecida entre centenas. No banco ela vale
para todas, inclusive para a que você ainda não escreveu.

**Por que o teste ataca.** Testar que a pessoa vê o que é dela não prova nada sobre o que é dos outros. O teste entra com gente de uma
empresa e tenta ler, criar, alterar, mover e apagar na outra. A lista de tabelas sai do próprio banco: tabela nova sem proteção reprova
sozinha.

**Por que toda pergunta tem uma recomendada.** Quem está começando não sabe o que responder, e trava. Com a recomendada, "não sei" vira uma
decisão boa, escrita no plano, que dá para mudar.

**Por que o limite da IA é código.** "Nunca dê desconto" num texto é um pedido, e quem conversa com a IA pode convencê-la. Uma função que
recusa ninguém convence.

**Por que existe a situação "incerto".** Quando a resposta não chega, a mensagem pode ter saído. Mandar de novo às cegas repete, e dar como
falha faz alguém mandar outra. O sistema diz que não sabe, e uma pessoa confere.

As regras vieram da [Vetora](https://www.vetoracrm.com), um CRM multitenant, e foram escritas de novo para servir a qualquer ramo.
Nenhum código dela está aqui.

## O que a skill não faz

- Não entrega telas prontas nem um sistema pronto para clonar. Ela conduz a construção do seu.
- Só conhece Next.js com Supabase. As perguntas e as armadilhas servem para outras tecnologias, e o SQL e os testes não.
- Não cria conta, não publica e não cobra por você.
- Não garante segurança. O conferidor acha defeitos conhecidos, e diz no fim o que ele não olha.
- Não dá parecer jurídico. A parte de LGPD é um começo de conversa com quem entende.
- O teste ataca as tabelas, num Postgres de memória que imita o Supabase, e não no seu projeto. Ele não vê o que você mudar à mão
  no painel, nem arquivo, login e tela.

## Rodar os testes deste repositório

```bash
npm ci
npm test
```

Eles aplicam o banco modelo, atacam o isolamento, estragam as travas de propósito para ver se o teste acusa, e rodam os exemplos que
estão nos documentos.

## Quem fez

[Jefferson Monteiro](https://jeffsmf-dev.vercel.app), engenheiro de software e IA, com o Claude.
[LinkedIn](https://www.linkedin.com/in/jeffersonmonteiropy/) e [GitHub](https://github.com/JeffersonMFti).

Quer fazer um aplicativo de celular? A skill irmã é a [app-do-zero-a-loja](https://github.com/JeffersonMFti/app-do-zero-a-loja).

Licença [MIT](LICENSE): use, modifique e redistribua à vontade. Achou um erro ou uma regra que mudou? Abra uma *issue* ou um *pull request*.
