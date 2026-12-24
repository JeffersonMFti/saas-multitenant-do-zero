# NOME DO SISTEMA

UMA FRASE sobre o que ele faz e para quem. Next.js e Supabase. Várias empresas usam o mesmo sistema, e cada uma vê só o
que é dela.

O plano aprovado está em `docs/plano.md`. O que não está nele não se constrói sem perguntar antes.

## Comandos

- `npm test`: todos os testes, inclusive o que prova o isolamento entre empresas.
- `npm run dev`: roda no computador.
- `npm run build`: a mesma construção que a hospedagem faz.

## Regras que não se quebram

1. **Tabela com dado de empresa nasce protegida.** `empresa_id`, RLS (a regra do banco que decide quem vê cada linha),
   permissões e políticas vão na mesma migration. Depois, uma linha em `PODE` e outra em `semear()`, em
   `testes/banco-de-teste.mjs`. Separar em duas migrations deixa a tabela aberta no meio.
2. **Quem decide o acesso é o banco.** Esconder um botão ajuda quem usa e não segura quem ataca. O papel da pessoa se lê da
   tabela `membros`, nunca da tela nem do token do login.
3. **Migration publicada não se edita.** O conserto é uma migration nova. Editar a antiga deixa os bancos diferentes.
4. **A chave secreta do Supabase só existe no servidor**, em webhook e tarefa agendada, porque ela passa por cima da RLS.
   Nunca em arquivo com `"use client"`, em variável `NEXT_PUBLIC_`, em código ou na conversa.
5. **Dinheiro em centavos inteiros**, e só vira "R$" na hora de mostrar. O preço se copia para a venda.
6. **Data com fuso** (`timestamptz`). "Hoje" e "este mês" saem do fuso da empresa, nunca do relógio do servidor.
7. **Webhook confere a assinatura** antes de tudo, e o mesmo aviso duas vezes conta uma vez (`registrar_evento`).
8. **Mensagem só sai pela `fila_de_envio`.** É ela que impede a repetida e respeita quem pediu para parar.
9. **O limite da IA mora no código**, e não no texto de instruções. Ação que não está na lista é recusada.
10. **Resposta do supabase-js se confere:** o erro vem em `error`, não estoura. Zero linhas num `update` quer dizer que nada
    mudou.
11. **Teste que reprova aponta para o código.** Não apague, não pule e não afrouxe teste para passar.

## Como trabalhar aqui

- Uma fatia por vez, de ponta a ponta: banco, servidor, tela e teste. Só depois vem a próxima.
- Em regra de negócio, permissão, cálculo e integração, o teste vem antes do código.
- Para cada coisa nova, responda: quem escreve, quem lê, quem chama, e o que aparece quando falha.
- Antes de dizer "pronto", rode `npm test` e `npm run build` e cole a saída. O que não foi conferido se diz.
- Dois consertos errados seguidos no mesmo ponto: pare e conte o que descobriu.
- Pergunte antes de apagar dado, mudar quem pode o quê, instalar pacote ou ligar algo que cobra. E antes de todo
  `npx supabase db push --remote --yes`, depois de mostrar o que o `--dry-run` listou.
- Fale em português comum, e explique o termo técnico na primeira vez que ele aparecer.
