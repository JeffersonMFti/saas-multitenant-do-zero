#!/usr/bin/env node
// Confere um projeto Next.js + Supabase que atende várias empresas.
//
//   node conferir.mjs [pasta] [--json]
//
// Só lê: não grava, não usa a rede e nunca mostra o valor de um segredo que reconhece. Precisa só do Node 20 ou mais novo.
// Saída 0 sem erro (aviso não derruba), 1 com erro, 2 quando o comando foi usado errado.
//
// O SQL é lido na ordem do nome dos arquivos e o que vale é o estado final: um defeito consertado numa migration
// mais nova sai da lista, porque migration publicada não se edita.
//
// Exceção se declara na linha de cima do achado, com o motivo entre parênteses:
//   -- conferir: ok tabela-sem-empresa (lista de planos, igual para todas as empresas)

import { readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'

const USO = 'Uso: node conferir.mjs [pasta] [--json]'

const REGRAS = [
  'tabela-sem-rls', 'rls-sem-politica', 'tabela-sem-empresa', 'tabela-sem-grant', 'politica-aberta', 'view-fura-rls',
  'funcao-sem-search-path', 'funcao-sem-revoke', 'dinheiro-quebrado', 'data-sem-fuso',
  'chave-secreta-no-navegador', 'segredo-no-codigo', 'env-fora-do-gitignore',
  'webhook-sem-assinatura', 'sem-teste-de-isolamento', 'excecao-invalida',
]

const NAO_CONFERE = [
  'se cada política deixa entrar só quem deve: quem prova isso é o teste de isolamento;',
  'o que foi feito direto no painel do Supabase e não está em arquivo;',
  'a lógica das telas e das rotas, e se cada uma confere quem está pedindo;',
  'o que uma função "security definer" faz por dentro, e se ela confere a empresa de quem chama;',
  'segredo num formato que ele não conhece, ou que já foi apagado mas continua no histórico do Git;',
  'pastas geradas (node_modules, dist, build, out, coverage), pastas que começam com ponto e atalhos.',
]

// ============================================================ Ler a pasta

const MAIOR_ARQUIVO = 1024 * 1024
const PASTA_PULADA = /^(\.(?!github$).*|node_modules|dist|build|out|coverage)$/i
const ARQUIVO_LIDO = /^\.env(\..+)?$|^\.gitignore$|\.(sql|[cm]?[jt]sx?|jsonc?|mdx?|ya?ml|toml|html?|txt|sh|ps1|py)$/i
const TRAVA_DE_VERSAO = /^(package-lock|npm-shrinkwrap)\.json$|^pnpm-lock\.yaml$/i

function lerPasta(raiz) {
  const textos = new Map()
  const pulados = []
  const andar = (pasta) => {
    let itens = []
    try {
      itens = readdirSync(path.join(raiz, pasta), { withFileTypes: true })
    } catch (erro) {
      pulados.push({ arquivo: pasta || '.', motivo: `não deu para abrir (${erro.code})` })
    }
    for (const item of itens) {
      const nome = pasta ? `${pasta}/${item.name}` : item.name
      // Atalho não é pasta nem arquivo para o readdir, então ele fica de fora sozinho.
      if (item.isDirectory() && !PASTA_PULADA.test(item.name)) andar(nome)
      if (!item.isFile() || !ARQUIVO_LIDO.test(item.name) || TRAVA_DE_VERSAO.test(item.name)) continue
      try {
        const inteiro = path.join(raiz, nome)
        if (statSync(inteiro).size > MAIOR_ARQUIVO) pulados.push({ arquivo: nome, motivo: 'maior que 1 MB' })
        else textos.set(nome, lerTexto(inteiro))
      } catch (erro) {
        pulados.push({ arquivo: nome, motivo: `não deu para ler (${erro.code})` })
      }
    }
  }
  andar('')
  return { textos: new Map([...textos].sort(([a], [b]) => (a < b ? -1 : 1))), pulados }
}

// O PowerShell do Windows grava em UTF-16 quando se usa ">". O fim de linha dele também é outro.
function lerTexto(caminho) {
  const bytes = readFileSync(caminho)
  const texto = bytes.toString(bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf16le' : 'utf8')
  return texto.replace(/^\ufeff/, '').replaceAll('\r\n', '\n')
}

function linhaDe(texto, posicao) {
  let linha = 1
  for (let i = texto.indexOf('\n'); i !== -1 && i < posicao; i = texto.indexOf('\n', i + 1)) linha++
  return linha
}

// Troca por espaços sem mudar o tamanho: assim a posição de tudo o mais continua valendo.
const apagar = (texto) => texto.replace(/[^\n]/g, ' ')

// ============================================================ Ler SQL

const PEDACOS_DE_SQL = /--[^\n]*|\/\*[\s\S]*?\*\/|e'(?:\\[\s\S]|''|[^'\\])*'|'(?:''|[^'])*'|"(?:""|[^"])*"|\$([\p{L}_][\p{L}\p{N}_]*)?\$[\s\S]*?\$\1\$/giu

// Tira comentário, corpo de função e (se pedido) texto entre aspas. Nome entre aspas fica, sem os sinais.
function limparSql(sql, { manterTexto = false } = {}) {
  return sql.replace(PEDACOS_DE_SQL, (pedaco) => {
    if (/^(--|\/\*)/.test(pedaco)) return apagar(pedaco)
    if (pedaco[0] === '"') return `"${pedaco.slice(1, -1).replace(/[^\p{L}\p{N}_$ \n]/gu, (c) => '_'.repeat(c.length))}"`
    if (pedaco[0] === '$') {
      const marca = pedaco.slice(0, pedaco.indexOf('$', 1) + 1)
      return marca + apagar(pedaco.slice(marca.length, -marca.length)) + marca
    }
    if (manterTexto) return pedaco
    const abre = pedaco.indexOf("'") + 1
    return pedaco.slice(0, abre) + apagar(pedaco.slice(abre, -1)) + "'"
  })
}

// Um comando por vez, já começando no create, alter, drop, grant ou revoke. Entra também nos blocos "do $$".
function* comandosDe(sql, base = 0) {
  const limpo = limparSql(sql)
  const comTexto = limparSql(sql, { manterTexto: true })
  for (let inicio = 0, fim; inicio < limpo.length; inicio = fim + 1) {
    fim = limpo.indexOf(';', inicio)
    if (fim === -1) fim = limpo.length
    const comando = limpo.slice(inicio, fim)
    const bloco = /^\s*do\b[^$]*(\$[^$]*\$)/i.exec(comando)
    if (bloco) {
      const de = inicio + bloco[0].length
      yield* comandosDe(sql.slice(de, sql.indexOf(bloco[1], de)), base + de)
      continue
    }
    const pulo = comando.search(/\b(create|alter|drop|grant|revoke)\s/i)
    if (pulo === -1) continue
    yield { posicao: base + inicio + pulo, limpo: comando.slice(pulo), comTexto: comTexto.slice(inicio + pulo, fim) }
  }
}

const PARTE = String.raw`(?:"[^"]+"|[\p{L}_][\p{L}\p{N}_$]*)`
const NOME = String.raw`${PARTE}(?:\s*\.\s*${PARTE})?`
// Nos padrões abaixo, um espaço vale qualquer espaço em branco.
const padrao = (fonte) =>
  new RegExp(`^${fonte.replaceAll('NOME', NOME).replaceAll('PARTE', PARTE).replaceAll(' ', String.raw`\s+`)}`, 'iu')

const semAspas = (nome) => (nome.startsWith('"') ? nome.slice(1, -1) : nome.toLowerCase())

function lerNome(texto) {
  const soNome = new RegExp(`^\\s*${NOME}`, 'u').exec(texto)?.[0] ?? '' // o que vem depois, como os argumentos, não é nome
  const partes = (soNome.match(new RegExp(PARTE, 'gu')) ?? ['']).map(semAspas)
  return { esquema: partes.length > 1 ? partes[0] : 'public', nome: partes.at(-1) }
}
const chaveDe = (texto) => {
  const { esquema, nome } = lerNome(texto)
  return `${esquema}.${nome}`
}

function fechaEm(texto, abre) {
  let nivel = 0
  for (let i = abre; i < texto.length; i++) {
    if (texto[i] === '(') nivel++
    if (texto[i] === ')' && --nivel === 0) return i
  }
  return texto.length
}

// Divide no separador, mas só onde não há parêntese aberto.
function dividir(texto, separador = /,/y) {
  const partes = []
  let nivel = 0
  let inicio = 0
  for (let i = 0; i < texto.length; i++) {
    if (texto[i] === '(') nivel++
    if (texto[i] === ')') nivel--
    separador.lastIndex = i
    const achou = nivel === 0 && separador.exec(texto)
    if (!achou) continue
    partes.push({ texto: texto.slice(inicio, i), inicio })
    inicio = i + achou[0].length
    i = inicio - 1
  }
  return [...partes, { texto: texto.slice(inicio), inicio }]
}

const papeisDe = (texto) => dividir(texto).map((p) => semAspas(p.texto.trim().replace(/^group\s+/i, '')))
const nomesDe = (texto) => dividir(texto.replace(/\s+(cascade|restrict)\s*$/i, '')).map((p) => p.texto.trim())

// Argumentos de uma função: quantos são e os tipos, para mostrar o comando pronto na correção.
function argumentosDe(texto) {
  const abre = texto.indexOf('(')
  if (abre === -1) return { quantos: null, tipos: '' }
  const partes = dividir(texto.slice(abre + 1, fechaEm(texto, abre))).map((p) => p.texto.trim()).filter(Boolean)
  const tipos = partes.map((p) => p
    .replace(/\s*(\bdefault\b|=)[\s\S]*$/i, '')
    .replace(/^(in|inout|variadic)\s+/i, '')
    .replace(new RegExp(`^${PARTE}\\s+(?=\\S)`, 'iu'), '')
    .replaceAll('"', ''))
  return { quantos: partes.length, tipos: tipos.join(', ') }
}

const COLUNA_DA_EMPRESA = /^(empresa|tenant|organization|organizacao|org|workspace|company|account|conta|clinica|loja|team)_?id$/i
const TABELA_RAIZ = /^(empresas|tenants|organizations|organizacoes|workspaces)$/i

// Lê todas as migrations e devolve como o banco fica no fim.
function lerBanco(textos) {
  const banco = { tabelas: new Map(), politicas: new Map(), funcoes: new Map(), views: new Map(), raizes: new Set(), desligadas: new Map() }
  const { tabelas, politicas, funcoes, views, raizes, desligadas } = banco
  const dePadrao = { grants: new Set(), revogada: new Set() } // o que "alter default privileges" muda para o que vem depois

  const acharFuncoes = (texto) => {
    const chave = chaveDe(texto)
    const { quantos } = argumentosDe(texto)
    const mesmoNome = [...funcoes.values()].filter((f) => f.chave === chave)
    return mesmoNome.length < 2 || quantos === null ? mesmoNome : mesmoNome.filter((f) => f.quantos === quantos)
  }
  const esquecerPoliticas = (tabela) => {
    for (const [chave, politica] of politicas) if (politica.tabela === tabela) politicas.delete(chave)
  }
  const anotarColuna = (tabela, texto, lugar) => {
    const coluna = /^\s*(PARTE)\s+(\S[\s\S]*)$/.source.replace('PARTE', PARTE)
    const achou = new RegExp(coluna, 'iu').exec(texto)
    if (!achou || /^\s*(constraint|primary|unique|foreign|check|exclude|like)\b/i.test(texto)) return
    const nome = semAspas(achou[1])
    tabela.colunas.set(nome, { tipo: achou[2].trim(), lugar })
    const referencia = new RegExp(`\\breferences\\s+(${NOME})`, 'iu').exec(texto)
    if (referencia && COLUNA_DA_EMPRESA.test(nome)) raizes.add(chaveDe(referencia[1]))
  }
  const anotarRaiz = (texto) => {
    const chave = new RegExp(`foreign\\s+key\\s*\\(\\s*(${PARTE})\\s*\\)\\s*references\\s+(${NOME})`, 'giu')
    for (const [, coluna, tabela] of texto.matchAll(chave)) {
      if (COLUNA_DA_EMPRESA.test(semAspas(coluna))) raizes.add(chaveDe(tabela))
    }
  }
  const condicaoDe = (c, palavra, de) => {
    const achou = new RegExp(`\\b${palavra}\\s*\\(`, 'i').exec(c.limpo.slice(de))
    if (!achou) return null
    const abre = de + achou.index + achou[0].length - 1
    return c.comTexto.slice(abre + 1, fechaEm(c.limpo, abre))
  }
  const lerPolitica = (c, de) => {
    const corpo = c.limpo.slice(de).search(/\b(using|with\s+check)\s*\(/i)
    const cabeca = c.limpo.slice(de, corpo === -1 ? undefined : de + corpo)
    const papeis = /\bto\s+([\s\S]+)$/i.exec(cabeca)
    return {
      operacao: /\bfor\s+(select|insert|update|delete)\b/i.exec(cabeca)?.[1].toLowerCase(),
      papeis: papeis ? papeisDe(papeis[1]) : null,
      restritiva: /\bas\s+restrictive\b/i.test(cabeca),
      condicoes: { using: condicaoDe(c, 'using', de), check: condicaoDe(c, 'with\\s+check', de) },
    }
  }

  const leitores = [
    [padrao('create (?:(?:global|local) )?(temp |temporary )?(?:unlogged )?table (if not exists )?(NOME)'), (c, m) => {
      const chave = chaveDe(m[3])
      if (m[1] || (m[2] && tabelas.has(chave))) return
      esquecerPoliticas(chave)
      desligadas.delete(chave)
      const tabela = { ...lerNome(m[3]), lugar: c.lugar(), colunas: new Map(), rls: null, grants: new Set(dePadrao.grants), semLista: true }
      tabelas.set(chave, tabela)
      const abre = m[0].length + c.limpo.slice(m[0].length).search(/\S/)
      if (c.limpo[abre] !== '(') return // "create table as select" e partição: não dá para ler as colunas
      tabela.semLista = false
      const corpo = c.limpo.slice(abre + 1, fechaEm(c.limpo, abre))
      for (const { texto, inicio } of dividir(corpo)) {
        anotarColuna(tabela, texto, c.lugar(abre + 1 + inicio + Math.max(0, texto.search(/\S/))))
      }
      anotarRaiz(corpo)
    }],
    [padrao('alter table (?:if exists )?(?:only )?(NOME)'), (c, m) => {
      let chave = chaveDe(m[1])
      for (const { texto, inicio } of dividir(c.limpo.slice(m[0].length))) {
        const lugar = c.lugar(m[0].length + inicio + Math.max(0, texto.search(/\S/)))
        const acao = texto.trim()
        const tabela = tabelas.get(chave)
        let a
        if (/^enable\s+row\s+level\s+security/i.test(acao)) {
          desligadas.delete(chave)
          if (tabela) tabela.rls = lugar
        } else if (/^disable\s+row\s+level\s+security/i.test(acao)) {
          desligadas.set(chave, lugar)
          if (tabela) tabela.rls = null
        } else if (/^add\s+(constraint|foreign)\b/i.test(acao)) {
          anotarRaiz(acao)
        } else if (!tabela) {
          continue
        } else if ((a = padrao('add (?:column )?(?:if not exists )?').exec(acao))) {
          anotarColuna(tabela, acao.slice(a[0].length), lugar)
        } else if ((a = padrao('alter (?:column )?(PARTE) (?:set data )?type ([\\s\\S]+)$').exec(acao))) {
          tabela.colunas.set(semAspas(a[1]), { tipo: a[2], lugar })
        } else if ((a = padrao('drop (?:column )?(?:if exists )?(PARTE)').exec(acao)) && !/^drop\s+constraint\b/i.test(acao)) {
          tabela.colunas.delete(semAspas(a[1]))
        } else if ((a = padrao('rename to (PARTE)').exec(acao))) {
          const nova = `${tabela.esquema}.${semAspas(a[1])}`
          tabelas.delete(chave)
          tabelas.set(nova, { ...tabela, nome: semAspas(a[1]) })
          for (const politica of politicas.values()) if (politica.tabela === chave) politica.tabela = nova
          chave = nova
        } else if ((a = padrao('rename (?:column )?(PARTE) to (PARTE)').exec(acao))) {
          const coluna = tabela.colunas.get(semAspas(a[1]))
          tabela.colunas.delete(semAspas(a[1]))
          if (coluna) tabela.colunas.set(semAspas(a[2]), coluna)
        }
      }
    }],
    [padrao('drop table (?:if exists )?([\\s\\S]+)$'), (c, m) => {
      for (const nome of nomesDe(m[1])) {
        tabelas.delete(chaveDe(nome))
        desligadas.delete(chaveDe(nome))
        esquecerPoliticas(chaveDe(nome))
      }
    }],
    [padrao('create policy (PARTE) on (NOME)'), (c, m) => {
      const { papeis, ...politica } = lerPolitica(c, m[0].length)
      const tabela = chaveDe(m[2])
      politicas.set(`${tabela}\n${semAspas(m[1])}`, { ...politica, papeis: papeis ?? ['public'], nome: semAspas(m[1]), tabela, lugar: c.lugar() })
    }],
    [padrao('alter policy (PARTE) on (NOME)'), (c, m) => {
      const antiga = politicas.get(`${chaveDe(m[2])}\n${semAspas(m[1])}`)
      if (!antiga) return
      const { papeis, condicoes } = lerPolitica(c, m[0].length)
      if (papeis && !/\brename\s+to\b/i.test(c.limpo)) antiga.papeis = papeis
      if (condicoes.using) antiga.condicoes.using = condicoes.using
      if (condicoes.check) antiga.condicoes.check = condicoes.check
    }],
    [padrao('drop policy (?:if exists )?(PARTE) on (NOME)'), (c, m) => {
      politicas.delete(`${chaveDe(m[2])}\n${semAspas(m[1])}`)
    }],
    [padrao('(grant|revoke) (?:grant option for )?([\\s\\S]+?) on ([\\s\\S]+?) (?:to|from) ([\\s\\S]+?)(?: with grant option| granted by [\\s\\S]+| cascade| restrict)?\\s*$'), (c, m) => {
      const dar = /^grant$/i.test(m[1])
      const tudo = /^all\b/i.test(m[2])
      const papeis = papeisDe(m[4])
      const emTabela = (tabela) => papeis.forEach((p) => (dar ? tabela.grants.add(p) : tudo && tabela.grants.delete(p)))
      const emFuncao = (funcao) => papeis.forEach((p) => (dar ? funcao.revogada.delete(p) : funcao.revogada.add(p)))
      const emEsquema = /^all\s+(tables|functions|routines|procedures)\s+in\s+schema\s+([\s\S]+)$/i.exec(m[3])
      if (emEsquema) {
        const esquemas = papeisDe(emEsquema[2])
        const [lista, aplicar] = /^tables$/i.test(emEsquema[1]) ? [tabelas, emTabela] : [funcoes, emFuncao]
        for (const item of lista.values()) if (esquemas.includes(item.esquema)) aplicar(item)
      } else if (/^(function|procedure|routine)\s/i.test(m[3])) {
        for (const nome of nomesDe(m[3].replace(/^\w+\s+/, ''))) acharFuncoes(nome).forEach(emFuncao)
      } else if (!/^(all|schema|sequence|database|domain|type|language|foreign|large|parameter|tablespace)\s/i.test(m[3])) {
        for (const nome of nomesDe(m[3].replace(/^table\s+/i, ''))) {
          const tabela = tabelas.get(chaveDe(nome))
          if (tabela) emTabela(tabela)
        }
      }
    }],
    [padrao('alter default privileges ([\\s\\S]*?)\\b(grant|revoke) [\\s\\S]+? on (tables|functions|routines) (?:to|from) ([\\s\\S]+?)(?: with grant option| cascade| restrict)?\\s*$'), (c, m) => {
      const dar = /^grant$/i.test(m[2])
      const soNoEsquema = /\bin\s+schema\b/i.test(m[1])
      for (const papel of papeisDe(m[4])) {
        if (/^tables$/i.test(m[3])) dePadrao.grants[dar ? 'add' : 'delete'](papel)
        // Com "in schema", o Postgres não consegue tirar de PUBLIC a permissão que ele mesmo dá a toda função nova.
        else if (dar) dePadrao.revogada.delete(papel)
        else if (papel !== 'public' || !soNoEsquema) dePadrao.revogada.add(papel)
      }
    }],
    [padrao('create (?:or replace )?(?:function|procedure) (NOME)\\s*(?=\\()'), (c, m) => {
      const { quantos, tipos } = argumentosDe(c.limpo)
      const chave = chaveDe(m[1])
      const resto = c.limpo.slice(fechaEm(c.limpo, m[0].length))
      const anterior = funcoes.get(`${chave}/${quantos}`)
      funcoes.set(`${chave}/${quantos}`, {
        ...lerNome(m[1]), chave, quantos, tipos, lugar: c.lugar(),
        definer: /\bsecurity\s+definer\b/i.test(resto),
        caminhoFixo: /\bset\s+"?search_path"?\s*(=|to\b)/i.test(resto),
        gatilho: /\breturns\s+"?(event_)?trigger\b/i.test(resto),
        revogada: anterior?.revogada ?? new Set(dePadrao.revogada), // recriar com os mesmos argumentos mantém as permissões
      })
    }],
    [padrao('alter (?:function|procedure|routine) (NOME)'), (c, m) => {
      for (const funcao of acharFuncoes(c.limpo.slice(m[0].length - m[1].length))) {
        if (/\bset\s+"?search_path"?\s*(=|to\b)/i.test(c.limpo)) funcao.caminhoFixo = true
        if (/\bsecurity\s+definer\b/i.test(c.limpo)) funcao.definer = true
        if (/\bsecurity\s+invoker\b/i.test(c.limpo)) funcao.definer = false
      }
    }],
    [padrao('drop (?:function|procedure|routine) (?:if exists )?([\\s\\S]+)$'), (c, m) => {
      for (const nome of nomesDe(m[1])) for (const f of acharFuncoes(nome)) funcoes.delete(`${f.chave}/${f.quantos}`)
    }],
    [padrao('create (?:or replace )?(temp |temporary )?(?:recursive )?(materialized )?view (?:if not exists )?(NOME)'), (c, m) => {
      if (m[1]) return
      const fim = c.limpo.slice(m[0].length).search(/\bas\b/i)
      const opcoes = c.comTexto.slice(m[0].length, m[0].length + Math.max(0, fim))
      views.set(chaveDe(m[3]), { ...lerNome(m[3]), lugar: c.lugar(), materializada: Boolean(m[2]), invoker: comInvoker(opcoes) })
    }],
    [padrao('alter view (?:if exists )?(NOME) set'), (c, m) => {
      const view = views.get(chaveDe(m[1]))
      if (view && /security_invoker/i.test(c.comTexto)) view.invoker = comInvoker(c.comTexto)
    }],
    [padrao('drop (?:materialized )?view (?:if exists )?([\\s\\S]+)$'), (c, m) => {
      for (const nome of nomesDe(m[1])) views.delete(chaveDe(nome))
    }],
  ]

  for (const [arquivo, texto] of textos) {
    if (!/\.sql$/i.test(arquivo)) continue
    for (const comando of comandosDe(cobrirSegredos(texto))) {
      const c = { ...comando, lugar: (desvio = 0) => ({ arquivo, linha: linhaDe(texto, comando.posicao + desvio) }) }
      for (const [forma, ler] of leitores) {
        const m = forma.exec(c.limpo)
        if (!m) continue
        ler(c, m)
        break
      }
    }
  }
  return banco
}

function comInvoker(opcoes) {
  const achou = /security_invoker"?\s*(?:=\s*'?(\w+))?/i.exec(opcoes)
  return Boolean(achou) && /^(true|on|1|yes)$/i.test(achou[1] ?? 'true')
}

// ============================================================ Regras do banco

const SO_O_SERVIDOR = new Set(['service_role', 'postgres', 'supabase_admin'])
const DATA_SEM_FUSO = /^timestamp\b(?!\s*(\(\s*\d+\s*\))?\s*with\s+time\s+zone)/i
const TIPO_QUEBRADO = /^(real|float[48]?|double\s+precision|money)\b/i
const NOME_DE_DINHEIRO = /valor|pre[cç]o|custo(?!m)|total|saldo|desconto|mensalidade|comiss|frete|juros|multa|sal[aá]rio|receita|despesa|pagamento|fatura|price|amount|cost|(^|_)fees?(_|$)|balance|discount|revenue/i
const NAO_E_DINHEIRO = /percent|porcent|(^|_)(pct|qtd|quantidade)(_|$)|al[ií]quota/i

// A condição não pergunta nada sobre a linha: só se a pessoa entrou, ou nem isso.
const CONDICAO_VAZIA = /^(true|1 ?= ?1|auth\.(uid|jwt)\(\) is not null|auth\.role\(\) ?= ?'authenticated'(::text)?|bucket_id ?= ?'[^']*'(::text)?)$/

function deixaPassar(condicao) {
  const semParenteses = (texto) => {
    let t = texto.trim()
    while (t.startsWith('(') && fechaEm(t, 0) === t.length - 1) t = t.slice(1, -1).trim()
    return t
  }
  const simples = condicao.toLowerCase().replaceAll('"', '').replace(/\s+/g, ' ')
    .replace(/\( ?select (auth\.\w+\(\))( as \w+)? ?\)/g, '$1')
  // Basta um lado do "or" estar aberto. No "and", todos precisam estar.
  return dividir(semParenteses(simples), /\bor\b/y).some((lado) =>
    dividir(semParenteses(lado.texto), /\band\b/y).every((parte) => CONDICAO_VAZIA.test(semParenteses(parte.texto))))
}

function regrasDoBanco(banco, achar) {
  const { tabelas, politicas, funcoes, views, raizes, desligadas } = banco

  for (const [chave, tabela] of tabelas) {
    const { esquema, nome, lugar, colunas, rls, grants, semLista } = tabela

    for (const [coluna, { tipo, lugar: onde }] of colunas) {
      const quebrado = TIPO_QUEBRADO.exec(tipo)?.[1].toLowerCase().replace(/\s+/g, ' ')
      if (quebrado === 'money') {
        achar('ERRO', 'dinheiro-quebrado', onde, `A coluna ${coluna} usa o tipo money, que muda de moeda conforme a configuração do servidor.`,
          'Use bigint e guarde centavos: R$ 19,90 é 1990.')
      } else if (quebrado && NOME_DE_DINHEIRO.test(coluna) && !NAO_E_DINHEIRO.test(coluna)) {
        achar('ERRO', 'dinheiro-quebrado', onde, `A coluna ${coluna} guarda dinheiro em ${quebrado}, um tipo que arredonda. A soma não fecha.`,
          'Use bigint e guarde centavos: R$ 19,90 é 1990.')
      }
      if (DATA_SEM_FUSO.test(tipo)) {
        achar('ERRO', 'data-sem-fuso', onde, `A coluna ${coluna} guarda a hora sem dizer de qual fuso. "Hoje" e "este mês" saem errados.`,
          'Use timestamptz.')
      }
    }

    if (esquema !== 'public') continue

    if (!rls && !desligadas.has(chave)) {
      achar('ERRO', 'tabela-sem-rls', lugar, `A tabela ${nome} não liga a RLS, a regra do banco que decide quem vê cada linha. Sem ela, quem tem a chave pública lê os dados de todas as empresas.`,
        `Na mesma migration: alter table public.${nome} enable row level security;`)
    } else if (rls && rls.arquivo !== lugar.arquivo) {
      achar('AVISO', 'tabela-sem-rls', lugar, `A tabela ${nome} só ganhou a RLS em ${rls.arquivo}. Entre uma migration e a outra ela ficou aberta.`,
        'Daqui para a frente, ligue a RLS na mesma migration que cria a tabela.')
    }

    const temPolitica = [...politicas.values()].some((p) => p.tabela === chave)
    const soServidor = grants.size > 0 && [...grants].every((papel) => SO_O_SERVIDOR.has(papel))
    if (rls && !temPolitica && !soServidor) {
      achar('ERRO', 'rls-sem-politica', rls, `A tabela ${nome} tem a RLS ligada e nenhuma política, a regra que diz quem pode ver cada linha. Ninguém lê nem grava, e o banco não avisa: a tela só fica vazia.`,
        'Crie uma política para cada operação que a tela usa. Se só o servidor mexe nela, dê grant só para service_role.')
    }

    const temEmpresa = [...colunas.keys()].some((coluna) => COLUNA_DA_EMPRESA.test(coluna))
    if (!temEmpresa && !semLista && !raizes.has(chave) && !TABELA_RAIZ.test(nome)) {
      achar('ERRO', 'tabela-sem-empresa', lugar, `A tabela ${nome} não tem a coluna empresa_id. Não dá para saber de qual empresa é cada linha.`,
        'Acrescente: empresa_id uuid not null references public.empresas (id). Se ela é igual para todas as empresas, declare a exceção na linha de cima, com o motivo.')
    }

    if (grants.size === 0) {
      achar('ERRO', 'tabela-sem-grant', lugar, `A tabela ${nome} não diz quem entra nela (grant). No Supabase de hoje, a tela recebe erro de permissão. Se ela foi criada antes de 30/10/2026, pode ter nascido aberta para todos.`,
        `Na mesma migration: revoke all on public.${nome} from public, anon, authenticated; e depois grant só do que a tela usa.`)
    }
  }

  for (const [chave, lugar] of desligadas) {
    achar('ERRO', 'tabela-sem-rls', lugar, `Aqui a RLS da tabela ${chave.replace(/^public\./, '')} é desligada, e os dados de todas as empresas ficam à vista.`,
      'Ligue de novo. Se uma tela ficou vazia, o que falta é uma política, não desligar a proteção.')
  }

  for (const { nome, tabela, papeis, operacao, restritiva, condicoes, lugar } of politicas.values()) {
    if (restritiva || papeis.every((papel) => SO_O_SERVIDOR.has(papel))) continue
    const expressoes = Object.values(condicoes).filter(Boolean)
    const onde = tabela.replace(/^public\./, '')
    if (expressoes.some((e) => /user_metadata|raw_user_meta_data/i.test(e))) {
      achar('ERRO', 'politica-aberta', lugar, `A política ${nome} confia em user_metadata, que a própria pessoa consegue editar.`,
        'Leia a empresa e o papel da tabela membros, que só o dono altera.')
    } else if (expressoes.some(deixaPassar)) {
      achar('ERRO', 'politica-aberta', lugar, `A política ${nome}, de ${onde}, não pergunta de qual empresa a pessoa é. Quem é de outra empresa também passa.`,
        onde === 'storage.objects'
          ? "Guarde cada arquivo numa pasta com o id da empresa e compare a pasta: (storage.foldername(name))[1] in (select privado.empresas_onde_sou('dono', 'gestor', 'atendente')::text)."
          : "Compare a empresa da linha com as da pessoa: empresa_id in (select privado.empresas_onde_sou('dono', 'gestor', 'atendente')).")
    } else if (operacao !== 'select' && papeis.includes('anon')) {
      achar('ERRO', 'politica-aberta', lugar, `A política ${nome} deixa quem nem entrou na conta mexer em ${onde}.`,
        'Troque "to anon" por "to authenticated". Formulário público grava pelo servidor, que confere antes.')
    }
  }

  for (const { esquema, nome, tipos, lugar, definer, caminhoFixo, gatilho, revogada } of funcoes.values()) {
    if (!definer) continue
    if (!caminhoFixo) {
      achar('ERRO', 'funcao-sem-search-path', lugar, `A função ${nome} roda com o poder de quem a criou (security definer) e não fixa o search_path. Dá para fazer ela usar outra tabela de mesmo nome.`,
        "Acrescente set search_path = '' e escreva os nomes completos, como public.contatos.")
    }
    const faltam = ['public', 'anon'].filter((papel) => !revogada.has(papel))
    if (esquema === 'public' && !gatilho && faltam.length) {
      achar('ERRO', 'funcao-sem-revoke', lugar, `A função ${nome} roda com o poder de quem a criou, e quem nem entrou na conta consegue chamar (falta tirar de ${faltam.join(' e de ')}).`,
        `revoke all on function public.${nome}(${tipos}) from public, anon; e depois grant execute só para quem usa.`)
    }
  }

  for (const { esquema, nome, lugar, materializada, invoker } of views.values()) {
    if (esquema !== 'public' || (invoker && !materializada)) continue
    achar('ERRO', 'view-fura-rls', lugar, `A view ${nome} lê com o poder de quem a criou e passa por cima da RLS: mostra os dados de todas as empresas.`,
      materializada
        ? 'View materializada não tem RLS. Crie fora do esquema public e leia por uma função que confere a empresa.'
        : `Crie com: create view public.${nome} with (security_invoker = true) as ...`)
  }
}

// ============================================================ Regras do código

const EH_CODIGO = /\.[cm]?[jt]sx?$/i
const EH_DOCUMENTO = /\.(mdx?|html?|txt)$/i
const EH_ENV = /(^|\/)\.env(\.[^/]+)?$/i
const ENV_DE_EXEMPLO = /\.(example|sample|template|exemplo)$/i
const EH_ROTA = /(^|\/)route\.[cm]?[jt]sx?$|(^|\/)pages\/api\/|(^|\/)functions\/[^/]+\/index\.[cm]?[jt]s$/i
const EH_TESTE = /[._-](test|teste|spec)\.[cm]?[jt]sx?$|(^|\/)tests?\/.*\.sql$/i

const PEDACOS_DE_CODIGO = /\\.|'(?:\\.|[^'\\\n])*'|"(?:\\.|[^"\\\n])*"|`(?:\\[\s\S]|[^`\\])*`|\/\/[^\n]*|\/\*[\s\S]*?\*\//g
const semComentarios = (codigo) => codigo.replace(PEDACOS_DE_CODIGO, (p) => (/^\/[/*]/.test(p) ? apagar(p) : p))

const VAI_PARA_O_NAVEGADOR = /\b(NEXT_PUBLIC|VITE|EXPO_PUBLIC)_\w+/g
const NOME_DE_SEGREDO = /SECRET|SERVICE_ROLE|SERVICE_KEY|PRIVATE|PASSWORD|SENHA|DATABASE_URL|DB_URL|(OPENAI|ANTHROPIC|CLAUDE|GEMINI|GROQ|OPENROUTER|RESEND|SENDGRID|TWILIO|WHATSAPP|META|ASAAS)\w*(KEY|TOKEN)/i

// `\b` não serve no começo: para ele, `_` é letra, e a chave colada depois de um nome (CHAVE_sb_secret_...) escaparia.
const SEGREDOS = [
  ['Chave secreta do Supabase', /(?<![A-Za-z0-9])sb_secret_[\w-]{20,}/g],
  ['Chave da Anthropic', /(?<![A-Za-z0-9])sk-ant-[\w-]{20,}/g],
  ['Chave da OpenRouter', /(?<![A-Za-z0-9])sk-or-[\w-]{20,}/g],
  ['Chave da OpenAI', /(?<![A-Za-z0-9])sk-(?!ant-|or-)(?=[\w-]*\d)(?=[\w-]*[A-Z])[\w-]{20,}/g],
  ['Chave do Google', /(?<![A-Za-z0-9])AIza[\w-]{35}/g],
  ['Chave da Groq', /(?<![A-Za-z0-9])gsk_[A-Za-z0-9]{40,}/g],
  ['Token do GitHub', /(?<![A-Za-z0-9])(gh[pousr]_[A-Za-z0-9]{30,}|github_pat_\w{40,})/g],
  ['Chave secreta da Stripe', /(?<![A-Za-z0-9])[sr]k_live_[A-Za-z0-9]{20,}/g],
  ['Segredo de webhook da Stripe', /(?<![A-Za-z0-9])whsec_[A-Za-z0-9+/]{20,}/g],
  ['Chave da Resend', /(?<![A-Za-z0-9])re_[A-Za-z0-9]{6,}_[A-Za-z0-9]{16,}/g],
  ['Token da Meta', /(?<![A-Za-z0-9])EAA[A-Za-z0-9]{60,}/g],
  ['Token do Mercado Pago', /(?<![A-Za-z0-9])APP_USR-\d{6,}-\d{4,}-[0-9a-f]{20,}-\d+/g],
  ['Chave do Asaas', /\$aact_[\w:=+/-]{30,}/g],
  ['Chave da Amazon', /(?<![A-Za-z0-9])AKIA[0-9A-Z]{16}(?![A-Za-z0-9])/g],
  ['Chave privada', /-----BEGIN ([A-Z]+ )*PRIVATE KEY-----/g],
]
const TOKEN_DO_SUPABASE = /(?<![A-Za-z0-9])eyJ[\w-]+\.(eyJ[\w-]+)\.[\w-]+/g
const ENDERECO_DO_BANCO = /(?<![A-Za-z0-9])postgres(?:ql)?:\/\/[^\s:@/'"`]+:([^\s@'"`]+)@([^\s:/'"`]+)/g

// Devolve o tipo, a posição e o tamanho. O valor não sai daqui.
function* segredosEm(texto) {
  const achado = (tipo, m) => ({ tipo, posicao: m.index, tamanho: m[0].length })
  for (const [tipo, forma] of SEGREDOS) for (const m of texto.matchAll(forma)) yield achado(tipo, m)
  for (const m of texto.matchAll(TOKEN_DO_SUPABASE)) {
    // A chave antiga do Supabase é um JWT. O papel vem escrito dentro dele: anon pode ser pública, service_role não.
    let papel
    try {
      papel = JSON.parse(Buffer.from(m[1], 'base64url').toString('utf8')).role
    } catch {
      continue
    }
    if (papel === 'service_role') yield achado('Chave service_role do Supabase', m)
  }
  for (const m of texto.matchAll(ENDERECO_DO_BANCO)) {
    const [, senha, servidor] = m
    const deExemplo = /^([[<{$%*]|x+$|(sua|your|senha|password)\b)/i.test(senha)
    if (!deExemplo && servidor.includes('.') && !servidor.startsWith('127.')) yield achado('Senha do banco', m)
  }
}

// Os achados repetem nomes que estão no projeto, e quem está começando cola a chave no lugar do nome. Por isso todo nome
// que vai para a tela sai do texto coberto. O tamanho não muda, para a linha e a posição do achado continuarem certas.
function cobrirSegredos(texto) {
  let coberto = texto
  for (const { posicao, tamanho } of segredosEm(texto)) {
    coberto = coberto.slice(0, posicao) + 'x'.repeat(tamanho) + coberto.slice(posicao + tamanho)
  }
  return coberto
}

function regrasDoCodigo(textos, achar) {
  for (const [arquivo, texto] of textos) {
    const lugar = (posicao) => ({ arquivo, linha: linhaDe(texto, posicao) })
    const coberto = cobrirSegredos(texto)
    const mostrar = (nome, posicao) => coberto.slice(posicao, posicao + nome.length)
    const ehEnv = EH_ENV.test(arquivo)

    // O .env de verdade é o lugar certo do segredo. Todo o resto vai para o Git.
    if (!ehEnv || ENV_DE_EXEMPLO.test(arquivo)) {
      for (const { tipo, posicao } of segredosEm(texto)) {
        achar('ERRO', 'segredo-no-codigo', lugar(posicao), `${tipo} à vista neste arquivo, que vai junto para o Git.`,
          'Troque a chave no painel do fornecedor (apagar daqui não basta, o Git guarda o passado) e leia a nova de uma variável do .env.')
      }
    }
    if (EH_DOCUMENTO.test(arquivo)) continue

    const codigo = EH_CODIGO.test(arquivo) ? semComentarios(texto) : texto.replace(/^\s*#.*$/gm, apagar)
    for (const m of codigo.matchAll(VAI_PARA_O_NAVEGADOR)) {
      if (!NOME_DE_SEGREDO.test(m[0].slice(m[1].length))) continue
      achar('ERRO', 'chave-secreta-no-navegador', lugar(m.index), `${mostrar(m[0], m.index)} tem nome de chave secreta e começa com ${m[1]}_, que manda o valor para o navegador de todo mundo.`,
        'Tire o prefixo, use só em código de servidor e troque a chave, porque a atual já pode ter vazado.')
    }
    if (ehEnv) {
      for (const m of codigo.matchAll(/^\s*(?:export\s+)?((?:NEXT_PUBLIC|VITE|EXPO_PUBLIC)_\w+)\s*=(.*)$/gm)) {
        const [achado] = segredosEm(m[2])
        const posicao = m.index + m[0].indexOf(m[1])
        if (achado) {
          achar('ERRO', 'chave-secreta-no-navegador', lugar(posicao), `${mostrar(m[1], posicao)} vai para o navegador, e o valor guardado nela é secreto (${achado.tipo.toLowerCase()}).`,
            'Ponha aqui a chave pública (sb_publishable_...) e guarde a secreta numa variável sem o prefixo. Troque a que ficou exposta.')
        }
      }
    }
    if (!EH_CODIGO.test(arquivo)) continue

    if (/^\s*(['"])use client\1/.test(codigo)) {
      for (const m of codigo.matchAll(/\bprocess\.env(?:\.(\w+)|\[\s*['"](\w+)['"]\s*\])/g)) {
        const nome = m[1] ?? m[2]
        if (!NOME_DE_SEGREDO.test(nome) || /^(NEXT_PUBLIC|VITE|EXPO_PUBLIC)_/.test(nome)) continue
        achar('ERRO', 'chave-secreta-no-navegador', lugar(m.index), `${mostrar(nome, m.index + m[0].lastIndexOf(nome))} é uma chave secreta lida num arquivo "use client", que roda no navegador.`,
          'Mova esta parte para uma rota ou uma Server Action, que rodam no servidor.')
      }
    }

    const ehWebhook = EH_ROTA.test(arquivo) && (/webhook/i.test(arquivo) || /hub\.(challenge|verify_token)/.test(codigo))
    const recebe = codigo.search(/\bPOST\b/)
    if (ehWebhook && (recebe !== -1 || !/route\.\w+$/.test(arquivo)) && !/hmac|signature|assinatura|timingSafeEqual|constructEvent|crypto\.subtle|svix/i.test(codigo)) {
      achar('AVISO', 'webhook-sem-assinatura', lugar(Math.max(0, recebe)), 'Esta rota recebe avisos de outro sistema e não confere a assinatura. Qualquer pessoa consegue mandar um aviso falso.',
        'Confira a assinatura antes de usar o corpo. Se ela é conferida em outro arquivo, declare a exceção com o motivo.')
    }
  }
}

function regraDoTeste(textos, banco, achar) {
  const comEmpresa = [...banco.tabelas.values()].find((t) => t.esquema === 'public' && [...t.colunas.keys()].some((c) => COLUNA_DA_EMPRESA.test(c)))
  const temTeste = [...textos].some(([arquivo, texto]) => EH_TESTE.test(arquivo)
    && (/isolamento|isolation|tenant|rls/i.test(arquivo) || /isolamento|isolation|outra empresa|(other|cross).tenant/i.test(texto)))
  if (comEmpresa && !temTeste) {
    achar('AVISO', 'sem-teste-de-isolamento', comEmpresa.lugar, 'O projeto separa os dados por empresa e não tem um teste que prove isso.',
      'Copie banco-de-teste.mjs e isolamento.teste.mjs, da pasta modelos da skill, para a pasta testes do projeto.')
  }
}

// ============================================================ .env e .gitignore

// Uma linha do .gitignore vira uma expressão. Cobre o que se usa para .env: *, **, ?, /, ! e pasta no fim.
function lerGitignore(texto) {
  return texto.split('\n').map((linha) => linha.trim()).filter((linha) => linha && !linha.startsWith('#')).map((linha) => {
    const nega = linha.startsWith('!')
    const so = linha.replace(/^!/, '')
    const soPasta = so.endsWith('/')
    const alvo = so.replace(/\/$/, '')
    const fonte = alvo.replace(/^\//, '').replace(/\*\*\/|\*\*|\*|\?|[.+^${}()|[\]\\]/g, (s) =>
      ({ '**/': '(?:.*/)?', '**': '.*', '*': '[^/]*', '?': '[^/]' })[s] ?? `\\${s}`)
    return { nega, forma: new RegExp(`^${alvo.includes('/') ? '' : '(?:.*/)?'}${fonte}${soPasta ? '/.*' : '(?:/.*)?'}$`) }
  })
}

function regraDoEnv(textos, achar) {
  // Vale a última linha que combina, do .gitignore da raiz até o da pasta do arquivo.
  const ignorado = (arquivo) => {
    let resposta = false
    for (const [nome, texto] of textos) {
      const pasta = nome.slice(0, -'.gitignore'.length)
      if (path.posix.basename(nome) !== '.gitignore' || !arquivo.startsWith(pasta)) continue
      for (const { nega, forma } of lerGitignore(texto)) if (forma.test(arquivo.slice(pasta.length))) resposta = !nega
    }
    return resposta
  }
  const correcao = 'Acrescente ao .gitignore as linhas .env, .env.* e !.env.example.'
  const deVerdade = [...textos.keys()].filter((nome) => EH_ENV.test(nome) && !ENV_DE_EXEMPLO.test(nome))
  for (const arquivo of deVerdade) {
    if (ignorado(arquivo)) continue
    achar('ERRO', 'env-fora-do-gitignore', { arquivo, linha: 1 }, 'Este arquivo guarda as chaves e não está no .gitignore. Ele vai junto no próximo envio para o GitHub.', correcao)
  }
  if (!deVerdade.length && textos.has('package.json') && !ignorado('.env') && !ignorado('.env.local')) {
    achar('ERRO', 'env-fora-do-gitignore', { arquivo: textos.has('.gitignore') ? '.gitignore' : 'package.json', linha: 1 },
      'O .gitignore não cobre o .env, o arquivo que guarda as chaves. Quando ele nascer, vai junto para o GitHub.', correcao)
  }
}

// ============================================================ Exceções

const EXCECAO = /conferir:\s*ok\b[ \t]*([\w-]*)[ \t]*(?:\((.*)\))?/
const EXCECAO_EM_COMENTARIO = /^\s*(--|\/\/|#|\{?\/\*|\*|<!--)\s*conferir:\s*ok\b/

function regraDaExcecao(textos, achar) {
  for (const [arquivo, texto] of textos) {
    if (EH_DOCUMENTO.test(arquivo)) continue
    texto.split('\n').forEach((linha, i) => {
      if (!EXCECAO_EM_COMENTARIO.test(linha)) return
      const [, regra, motivo] = EXCECAO.exec(linha)
      if (REGRAS.includes(regra) && motivo?.trim()) return
      achar('ERRO', 'excecao-invalida', { arquivo, linha: i + 1 },
        // Não repete o que está escrito ali: pode ser um segredo colado no lugar errado.
        regra && !REGRAS.includes(regra) ? 'Não existe regra com o nome escrito aqui, então esta exceção não vale.' : 'Exceção sem motivo não vale. Daqui a três meses ninguém lembra por que ela está aqui.',
        'Escreva assim: conferir: ok nome-da-regra (o motivo).')
    })
  }
}

// A exceção vale para a linha de baixo. Se houver várias, uma em cima da outra, todas valem.
function temExcecao(textos, { regra, arquivo, linha }) {
  if (regra === 'excecao-invalida') return false
  const linhas = textos.get(arquivo).split('\n')
  for (let i = linha - 2; i >= 0; i--) {
    const achou = EXCECAO.exec(linhas[i])
    if (!achou) return false
    if (achou[1] === regra && achou[2]?.trim()) return true
  }
  return false
}

// ============================================================ Juntar tudo e mostrar

function conferir(raiz) {
  const { textos, pulados } = lerPasta(raiz)
  const achados = new Map()
  const achar = (nivel, regra, { arquivo, linha }, problema, correcao) => {
    achados.set(`${regra} ${arquivo}:${linha} ${problema}`, { nivel, regra, arquivo, linha, problema, correcao })
  }
  const banco = lerBanco(textos)
  regrasDoBanco(banco, achar)
  regrasDoCodigo(textos, achar)
  regraDoTeste(textos, banco, achar)
  regraDoEnv(textos, achar)
  regraDaExcecao(textos, achar)

  const lista = [...achados.values()].filter((a) => !temExcecao(textos, a)).sort((a, b) =>
    b.nivel.localeCompare(a.nivel) || (a.arquivo < b.arquivo ? -1 : a.arquivo > b.arquivo ? 1 : a.linha - b.linha))
  // Nome de arquivo e de pasta também vai para a tela, sozinho ou no meio de uma frase.
  const paraMostrar = (item) =>
    Object.fromEntries(Object.entries(item).map(([campo, valor]) => [campo, typeof valor === 'string' ? cobrirSegredos(valor) : valor]))
  return {
    pasta: cobrirSegredos(raiz),
    arquivos: textos.size,
    erros: lista.filter((a) => a.nivel === 'ERRO').length,
    avisos: lista.filter((a) => a.nivel === 'AVISO').length,
    achados: lista.map(paraMostrar),
    pulados: pulados.map(paraMostrar),
    regras: REGRAS,
    naoConfere: NAO_CONFERE,
  }
}

function paraLer({ pasta, arquivos, erros, avisos, achados, pulados }) {
  const plural = (n, um, varios) => `${n} ${n === 1 ? um : varios}`
  return [
    `Conferindo ${pasta}`,
    '',
    ...achados.flatMap((a) => [
      `${a.nivel.padEnd(5)}  ${a.regra}  ${a.arquivo}:${a.linha}`,
      `       ${a.problema}`,
      `       Como corrigir: ${a.correcao}`,
      '',
    ]),
    ...pulados.map((p) => `Não li ${p.arquivo}: ${p.motivo}.`),
    ...(achados.some((a) => a.arquivo.endsWith('.sql')) ? ['Migration já publicada não se edita: o conserto vai numa migration nova, e este script leva as duas em conta.', ''] : []),
    `${plural(erros, 'erro', 'erros')} e ${plural(avisos, 'aviso', 'avisos')} em ${plural(arquivos, 'arquivo lido', 'arquivos lidos')}.`,
    '',
    'Passar aqui não é garantia de segurança. O que este script não confere:',
    ...NAO_CONFERE.map((item) => `  - ${item}`),
    '',
  ].join('\n')
}

function principal(args) {
  const usoErrado = (motivo) => {
    process.stderr.write(`${cobrirSegredos(motivo)}\n${USO}\n`)
    return 2
  }
  const opcaoEstranha = args.find((a) => a.startsWith('-') && a !== '--json')
  if (opcaoEstranha) return usoErrado(`Não conheço a opção ${opcaoEstranha}.`)
  const pastas = args.filter((a) => !a.startsWith('-'))
  if (pastas.length > 1) return usoErrado('Confiro uma pasta por vez. Se o nome tem espaço, ponha entre aspas.')

  const raiz = path.resolve(pastas[0] ?? '.')
  if (!statSync(raiz, { throwIfNoEntry: false })?.isDirectory()) return usoErrado(`Não achei a pasta ${raiz}.`)
  const resultado = conferir(raiz)
  if (resultado.arquivos === 0) return usoErrado(`Não achei nada para conferir em ${raiz}. Esta é a pasta do projeto?`)

  process.stdout.write(args.includes('--json') ? `${JSON.stringify(resultado, null, 2)}\n` : paraLer(resultado))
  return resultado.erros > 0 ? 1 : 0
}

process.exitCode = principal(process.argv.slice(2))
