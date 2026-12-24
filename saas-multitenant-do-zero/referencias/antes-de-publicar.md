# Antes de publicar

Leia quando a pessoa quiser pôr no ar, e de novo antes do primeiro cliente que paga. Cada item diz como saber que está
certo. O que não foi conferido entra no relatório como "não conferido", e não como "ok".

Preço, limite e regra de fornecedor mudam. As datas abaixo dizem quando a página foi lida: abra de novo no seu dia.

## 1. O que o computador confere

```bash
npm test                                             # inclui o teste de isolamento
node <pasta da skill>/scripts/conferir.mjs .         # zero erros; leia cada aviso
npm run build
```

Cole a saída no relatório. "Passou" sem a saída não vale.

## 2. O que só uma pessoa confere

Com **duas contas de verdade em duas empresas**, uma no navegador normal e outra na janela anônima:

- cadastre um contato em cada empresa. Nenhuma das duas vê o da outra, nem na busca, nem no total do painel;
- copie o endereço de uma ficha da empresa A e abra logado na B. Tem de dar "não encontrado";
- entre como atendente e tente o que é só do dono, inclusive pelo endereço da página;
- rebaixe um gestor com a tela dele aberta. No próximo clique ele já não pode;
- faça a primeira tarefa inteira no celular.

## 3. Chaves e segredos

- O Supabase tem duas chaves. A `sb_publishable_...` pode aparecer no navegador. A `sb_secret_...` passa por cima da RLS e
  só existe no servidor. Projeto mais antigo tem `anon` e `service_role`, com o mesmo papel, e elas têm data para acabar
  ([Supabase](https://supabase.com/docs/guides/getting-started/api-keys), conferido em 23/12/2026).
- No Next.js, tudo o que começa com `NEXT_PUBLIC_` vai para o navegador de quem visita. Segredo nunca leva esse começo.
- Os segredos moram no `.env.local`, que fica fora do Git, e na tela de variáveis de ambiente da hospedagem.
- **Vazou?** Troque a chave primeiro e limpe depois. Apagar a linha não adianta: o Git guarda o histórico.
- Teste e produção são dois projetos do Supabase, com chaves diferentes. Senão, um teste apaga dado de cliente.

## 4. Login

- **E-mail:** o serviço que já vem no Supabase é só para teste. Ele manda 2 mensagens por hora, e só para quem é da equipe do
  projeto. Antes de abrir para clientes, ligue um serviço de envio próprio
  ([Supabase](https://supabase.com/docs/guides/auth/auth-smtp), conferido em 23/12/2026).
- A lista de endereços para onde o login pode voltar tem só o seu domínio.
- "Esqueci a senha" foi testado do começo ao fim, com um e-mail de fora.
- No servidor, quem é a pessoa se confere com `supabase.auth.getClaims()`, e não com `getSession()`, que confia no que veio do
  navegador ([Supabase](https://supabase.com/docs/guides/auth/server-side/nextjs), conferido em 23/12/2026).

## 5. Banco

- **Cópia de segurança:** no plano gratuito não há cópia automática, e no Pro ela é diária e fica 7 dias. Os arquivos do
  Storage não entram em nenhuma ([Supabase](https://supabase.com/docs/guides/platform/backups), conferido em 23/12/2026).
  Cópia que ninguém restaurou não conta: restaure uma vez num projeto de teste.
- **Projeto gratuito parado:** ele é pausado depois de cerca de uma semana com pouco uso
  ([Supabase](https://supabase.com/docs/guides/platform/free-project-pausing), conferido em 23/12/2026).
- **Security Advisor:** é o conferidor do próprio Supabase, no painel do projeto. Rode e leia. Ele vai avisar que
  `criar_empresa` é `security definer`, e também `aceitar_convite` e `equipe_da_empresa`, se você já fez o convite. As três
  são de propósito: cada uma confere quem chama. Nome que não está em `EXCECOES.funcoesComPoder` é problema de verdade
  ([Supabase](https://supabase.com/docs/guides/database/database-advisors), conferido em 23/12/2026).
- **Mudar o banco com gente usando:** durante a publicação, o código antigo roda por alguns minutos no banco novo. Vá em
  passos: crie o que é novo sem obrigar, publique o código que usa, preencha o que falta, e só então obrigue ou apague.

## 6. Hospedagem

- O plano gratuito da Vercel é só para uso pessoal ou não comercial
  ([termos da Vercel](https://vercel.com/legal/terms), conferido em 23/12/2026). Sistema com cliente que paga pede o plano pago ou
  outra hospedagem.
- Confira o tempo máximo de uma função e de quanto em quanto tempo o agendador pode rodar. A fila de envio depende dos dois.

## 7. Saber que parou antes do cliente

Uma tarefa agendada roda estas consultas e avisa alguém, com nome, quando voltar alguma linha:

```sql
-- Avisos que chegaram e ninguém resolveu há mais de uma hora
select origem, count(*) as parados, min(recebido_em) as desde
  from public.eventos_recebidos
 where resolvido_em is null and recebido_em < now() - interval '1 hour'
 group by origem;

-- Mensagens de hoje que pedem uma pessoa, e as que já deviam ter saído
select empresa_id, estado, count(*) as quantas
  from public.fila_de_envio
 where (estado in ('falhou', 'incerto') and pego_em > now() - interval '1 day')
    or (estado = 'na_fila' and proxima_tentativa_em < now() - interval '15 minutes')
 group by empresa_id, estado;
```

O aviso precisa chegar por um caminho que não dependa da fila que parou.

## 8. LGPD, a lei brasileira de dados pessoais

Isto não é parecer jurídico. É o mínimo para a conversa com quem entende do assunto
([Lei 13.709/2018](https://www.planalto.gov.br/ccivil_03/_ato2015-2018/2018/lei/l13709.htm), conferida em 23/12/2026):

- **Quem é quem:** a empresa que usa o sistema decide o que fazer com os dados dos clientes dela (é a controladora). Você
  guarda e processa em nome dela (é o operador). Isso vai no contrato.
- **Dado sensível** (artigo 5º, II) inclui saúde, religião, origem racial, vida sexual, genética e biometria, e só se usa
  nos casos do artigo 11. Sistema para clínica quase sempre esbarra aqui. O caminho simples é não guardar.
- **Dado de criança** pede o consentimento, em destaque, de um dos pais ou do responsável (artigo 14). Vale para escola,
  esporte e festa. Prefira ter o responsável como contato.
- **Tenha pronto:** a página que diz o que é guardado e por quê, um jeito de a pessoa pedir cópia ou exclusão, e um roteiro
  para o caso de vazamento. A controladora precisa avisar a autoridade e as pessoas (artigo 48), então você avisa ela logo.
- **Apagar é apagar em todo lugar:** banco, arquivos e os fornecedores para onde o dado foi.

## 9. No dia

- Publique cedo, com alguém olhando, e nunca na sexta à noite.
- Deixe escrito como voltar para a versão anterior, e teste uma vez.
- Nos primeiros dias, uma mudança por vez. Com três juntas, ninguém sabe qual quebrou.
