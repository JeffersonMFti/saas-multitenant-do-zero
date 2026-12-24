# Dinheiro, data e fuso

Leia antes de criar coluna de valor ou de data, tela que soma, relatório por período ou lembrete com hora marcada.
Erro daqui não aparece no teste rápido: aparece no fechamento do mês, quando o total não bate.

## Dinheiro

**Centavos inteiros, do começo ao fim.** R$ 19,90 é `1990`, na tela, na conta e no banco (`valor_centavos bigint`).
Número com vírgula guarda uma aproximação, e a soma de muitas aproximações não fecha. Só vira "R$ 19,90" na hora
de mostrar. O `modelos/dinheiro.ts` faz as duas pontas: `lerReais` e `formatarReais`.

**Campo que não deu para ler não é zero.** `lerReais` devolve `null` quando não tem certeza, e a tela pergunta de
novo. Trocar por zero é perigoso porque zero costuma significar alguma coisa: de graça, sem limite, sem desconto.

**O preço se copia para a venda.** Na hora de fechar o negócio, grave o valor nele. Se a tela lê o preço da tabela de
preços, o reajuste de amanhã muda a venda de ontem.

**Desconto e parcela arredondam uma vez só, num lugar só.** R$ 100,00 em 3 vezes são 3334 + 3333 + 3333. Divida,
arredonde para baixo e ponha os centavos que sobraram nas primeiras parcelas. A soma das parcelas é sempre o total.

**O total é a soma das linhas que a pessoa está vendo.** Calcular o total por outro caminho, com outro
arredondamento, dá um centavo de diferença, e um centavo basta para ninguém confiar no resto.

**Some no banco.** Sem outro ajuste, a API do Supabase para na linha 1.000, e não avisa que cortou
([Supabase](https://supabase.com/docs/guides/local-development/cli/config), `api.max_rows`, conferido em 23/12/2026).
Quem soma no navegador soma as primeiras mil.

## Data

Existem duas coisas com o nome de data, e trocar uma pela outra é a origem de quase todo erro:

| O que é | Exemplos | Tipo no banco |
|---|---|---|
| Um instante: aconteceu naquele segundo | venda fechada, mensagem enviada, início da consulta | `timestamptz` |
| Um dia do calendário, sem hora | nascimento, vencimento do boleto, feriado | `date` |

`timestamp` sem o `tz` não é nenhum dos dois: guarda "14:00" sem dizer de onde. O conferidor acusa.

**O servidor vive em outro fuso.** Ele usa UTC, o horário de referência do mundo, três horas à frente de Brasília.
Uma venda das 21h30 do dia 31 já é dia 1º para ele, e cai no mês errado. Por isso "hoje" e "este mês" saem do fuso da
empresa (`empresas.fuso`), e nunca do relógio do servidor nem do navegador de quem olha.

Guarde o **nome** do fuso (`America/Sao_Paulo`), não o número de horas. Horário de verão vai e volta por decreto, e a
lista oficial de fusos acompanha.

**Um período vai do começo do primeiro dia até antes do começo do dia seguinte ao último.** Escrever "até 31/03 às
23:59:59" perde o último segundo do mês. A fundação já traz `hoje_da_empresa` e `inicio_do_dia`:

```sql
create function public.vendas_do_mes(p_empresa uuid) returns table (quantidade bigint, total_centavos bigint)
language sql stable set search_path = '' as $$
  with mes as (
    select date_trunc('month', public.hoje_da_empresa(p_empresa)::timestamp)::date as primeiro_dia
  )
  select count(*), coalesce(sum(n.valor_centavos), 0)::bigint
    from public.negocios n, mes
   where n.empresa_id = p_empresa and n.situacao = 'ganho'
     and n.fechado_em >= public.inicio_do_dia(p_empresa, mes.primeiro_dia)
     and n.fechado_em < public.inicio_do_dia(p_empresa, (mes.primeiro_dia + interval '1 month')::date)
$$;
revoke all on function public.vendas_do_mes(uuid) from public, anon;
grant execute on function public.vendas_do_mes(uuid) to authenticated, service_role;
```

Para um gráfico por dia, agrupe pelo dia da empresa: `(fechado_em at time zone fuso)::date`. Dia sem venda não
aparece no resultado, e a tela precisa completar com zero.

**No TypeScript**, `toISOString().slice(0, 10)` devolve o dia em UTC. Para o dia da empresa:

```ts
/** O dia do calendário em que um instante cai, no relógio da empresa. Exemplo: "2026-03-31". */
export function diaNaEmpresa(instante: Date, fuso: string): string {
  const partes = new Intl.DateTimeFormat('en', { timeZone: fuso, year: 'numeric', month: '2-digit', day: '2-digit' })
    .formatToParts(instante)
  const ler = (tipo: string) => partes.find((parte) => parte.type === tipo)!.value
  return `${ler('year')}-${ler('month')}-${ler('day')}`
}
```

Outras três que enganam:

- `new Date('2026-03-31')` é meia-noite em UTC, ou seja, ainda dia 30 em Brasília. Dia do calendário se guarda e se
  mostra como texto `AAAA-MM-DD`, sem passar por `Date`.
- `setMonth` transborda: 31 de janeiro mais um mês vira 3 de março. "Mesmo dia do mês que vem" precisa de regra
  escrita: vale o último dia do mês quando o dia não existe.
- `getHours()` no servidor responde em UTC. "Mandar às 9h" se calcula com o fuso da empresa.

## O que testar

- Venda às 21h30 do último dia do mês: conta neste mês, e não no próximo.
- Venda no primeiro instante do mês seguinte: não conta.
- Empresa num fuso diferente do seu.
- Parcelas que não dividem certo: a soma é o total.
- "1.500,00", "1500", "R$ 1.500", vazio e "abc" no campo de valor.
- O teste roda com o relógio do computador em UTC (`TZ=UTC`). No fuso de casa, o erro se esconde.
