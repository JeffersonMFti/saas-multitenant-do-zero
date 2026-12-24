// Confere a própria skill: cabeçalho, links, perguntas combinadas e README.
import test, { describe } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { stripTypeScriptTypes } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const NOME = 'saas-multitenant-do-zero'
const RAIZ = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const SKILL = path.join(RAIZ, NOME)
const ler = (...partes) => readFileSync(path.join(RAIZ, ...partes), 'utf8').replaceAll('\r\n', '\n')

const listar = (pasta) => readdirSync(path.join(RAIZ, pasta), { withFileTypes: true }).flatMap((d) => {
  const nome = pasta ? `${pasta}/${d.name}` : d.name
  if (['node_modules', '.git'].includes(d.name)) return []
  return d.isDirectory() ? listar(nome) : [nome]
})
const TODOS = listar('')
const DOCUMENTOS = TODOS.filter((a) => a.endsWith('.md'))
const REFERENCIAS = TODOS.filter((a) => a.startsWith(`${NOME}/referencias/`))
const blocos = (texto, lingua) => [...texto.matchAll(new RegExp(`^\`\`\`${lingua}\\n([\\s\\S]*?)^\`\`\`$`, 'gm'))].map((m) => m[1])

describe('SKILL.md', () => {
  const texto = () => ler(NOME, 'SKILL.md')

  test('cabeçalho com nome igual ao da pasta e descrição entre aspas', () => {
    const cabecalho = /^---\n([\s\S]*?)\n---\n/.exec(texto())
    assert.ok(cabecalho, 'falta o cabeçalho entre ---')
    const [nome, descricao, ...resto] = cabecalho[1].split('\n')
    assert.equal(nome, `name: ${NOME}`)
    // Sem aspas, um dois-pontos no texto quebra a leitura e o instalador não acha a skill.
    const [, valor] = /^description: "((?:[^"\\]|\\.)*)"$/.exec(descricao) ?? []
    assert.ok(valor, 'a descrição precisa caber numa linha, entre aspas duplas')
    assert.ok(valor.length <= 1024, `${valor.length} caracteres`)
    assert.doesNotMatch(valor, /[<>]/)
    assert.match(valor, /quero criar um CRM/i)
    assert.deepEqual(resto, [])
  })

  test('curto o bastante para ser lido inteiro', () => {
    assert.ok(texto().split('\n').length <= 250, `${texto().split('\n').length} linhas`)
  })

  test('o plano tem tamanho em número, e o modelo tem lugar para tudo o que a etapa 2 pede', () => {
    const etapa = /^## Etapa 2[\s\S]*?(?=^## )/m.exec(texto())[0]
    assert.match(etapa, /até 500 palavras/)
    const modelo = ler(NOME, 'modelos', 'spec-de-uma-pagina.md')
    assert.ok(modelo.split(/\s+/).length <= 360, `o modelo já tem ${modelo.split(/\s+/).length} palavras`)
    const partes = [...etapa.matchAll(/"(O que [^"]+)"/g)].map(([, nome]) => nome)
    assert.ok(partes.length >= 3, `só achei ${partes}`)
    for (const parte of partes) assert.ok(modelo.includes(`## ${parte}\n`), `o modelo não tem "${parte}"`)
  })

  test('diz quando ler cada referência e quando usar cada modelo', () => {
    for (const arquivo of TODOS.filter((a) => a.startsWith(`${NOME}/`) && !a.endsWith('SKILL.md'))) {
      assert.ok(texto().includes(arquivo.slice(NOME.length + 1)), `SKILL.md não cita ${arquivo}`)
    }
  })
})

describe('documentos', () => {
  test('as referências pedidas existem e cabem numa leitura', () => {
    assert.deepEqual(REFERENCIAS.map((r) => path.posix.basename(r, '.md')).sort(), [
      'agente-de-ia', 'antes-de-publicar', 'armadilhas', 'convidar-para-a-equipe', 'dinheiro-data-e-fuso',
      'integracoes-e-whatsapp', 'isolamento-entre-empresas', 'perguntas',
    ])
    for (const r of REFERENCIAS) assert.ok(ler(r).split('\n').length <= 220, `${r}: ${ler(r).split('\n').length} linhas`)
  })

  test('todo link relativo e todo arquivo citado existem', () => {
    for (const documento of DOCUMENTOS) {
      const pasta = path.posix.dirname(documento)
      const texto = ler(documento)
      for (const [, alvo] of texto.matchAll(/\]\((?!https?:|mailto:|#)([^)\s]+)\)/g)) {
        assert.ok(existsSync(path.join(RAIZ, pasta, alvo.replace(/#.*$/, ''))), `${documento} aponta para ${alvo}`)
      }
      if (documento === `${NOME}/modelos/CLAUDE.md` || documento === `${NOME}/modelos/spec-de-uma-pagina.md`) continue // vão para o projeto da pessoa
      for (const [, alvo] of texto.matchAll(/`((?:referencias|modelos|scripts)\/[\w.-]+)`/g)) {
        assert.ok(existsSync(path.join(SKILL, alvo)), `${documento} cita ${alvo}`)
      }
    }
  })

  test('fato que muda com o tempo vem com a data e o link da fonte', () => {
    for (const documento of DOCUMENTOS) {
      for (const paragrafo of ler(documento).split(/\n\s*\n|\n(?=[-*|] )/)) {
        if (/conferid[oa] em/i.test(paragrafo)) assert.match(paragrafo, /\d{2}\/\d{2}\/\d{4}[\s\S]*https:\/\/|https:\/\/[\s\S]*\d{2}\/\d{2}\/\d{4}/, `${documento}: ${paragrafo.slice(0, 80)}`)
      }
    }
  })

  // Desde a versão 3 do programa do Supabase, sem --remote o comando mexe no banco do próprio computador.
  test('comando que sobe o banco diz que é para a nuvem', () => {
    const comandos = DOCUMENTOS.flatMap((d) => [...ler(d).matchAll(/supabase db push[^`\n]*/g)].map(([c]) => [d, c]))
    assert.ok(comandos.length, 'nenhum documento ensina a subir o banco')
    for (const [documento, comando] of comandos) {
      assert.match(comando, /--remote/, `${documento}: ${comando}`)
      assert.match(comando, /--dry-run|--yes/, `${documento}: ${comando}: rodado por um agente, sem --yes ele recusa e não muda nada`)
    }
    // Sem ligar a pasta ao projeto, o comando falha. E a pessoa vê o ensaio antes de dizer sim.
    const etapa = ler(NOME, 'SKILL.md')
    const ordem = ['supabase login', 'supabase link', 'db push --dry-run --remote', 'db push --remote --yes'].map((c) => etapa.indexOf(c))
    assert.ok(ordem.every((lugar, i) => lugar > (ordem[i - 1] ?? 0)), `fora de ordem no SKILL.md: ${ordem}`)
  })

  test('os exemplos em TypeScript têm sintaxe válida', () => {
    const exemplos = DOCUMENTOS.flatMap((d) => blocos(ler(d), 'ts').map((codigo) => ({ d, codigo })))
    assert.ok(exemplos.length >= 3)
    for (const { d, codigo } of exemplos) assert.doesNotThrow(() => stripTypeScriptTypes(codigo), `${d}: ${codigo.slice(0, 80)}`)
  })

  test('zero travessão em todo o repositório', () => {
    const travessao = /[\u2013\u2014\u2015]/
    for (const arquivo of TODOS) {
      const linhas = ler(arquivo).split('\n')
      const i = linhas.findIndex((l) => travessao.test(l))
      assert.equal(i, -1, `${arquivo}:${i + 1}`)
    }
  })
})

describe('perguntas', () => {
  const rodadas = () => ler(NOME, 'referencias', 'perguntas.md').split(/^## (?=Rodada)/m).slice(1).map((bloco) => ({
    nome: bloco.split('\n')[0],
    perguntas: [...bloco.matchAll(/^\d+\. \*\*(.+?)\*\*\n +- Recomendada: (.+)$/gm)].map(([, pergunta, recomendada]) => ({ pergunta, recomendada })),
    numeradas: [...bloco.matchAll(/^\d+\. /gm)].length,
  }))

  test('no máximo 6 por rodada, e toda pergunta tem uma resposta recomendada', () => {
    assert.ok(rodadas().length >= 2)
    for (const { nome, perguntas, numeradas } of rodadas()) {
      assert.ok(perguntas.length >= 1 && perguntas.length <= 6, `${nome}: ${perguntas.length} perguntas`)
      assert.equal(perguntas.length, numeradas, `${nome}: pergunta sem recomendada`)
    }
  })

  test('as quatro que estão no site aparecem na primeira rodada, com a mesma resposta', () => {
    const primeira = rodadas()[0].perguntas
    for (const combinada of [
      ['Quem usa: a sua empresa ou várias?', 'Várias. Separar os dados por empresa desde o primeiro dia é barato. Depois do primeiro cliente, fica caro.'],
      ['Quem pode ver e mexer em quê?', 'Três papéis: dono, gestor e atendente. O banco confere o papel, não a tela.'],
      ['Como você vai cobrar?', 'Mensalidade fixa por empresa. Cobrança por usuário entra quando alguém pedir.'],
      ['O que a IA pode decidir sozinha?', 'Só o que dá para desfazer. Desconto, preço e promessa esperam uma pessoa aprovar.'],
    ]) assert.ok(primeira.some((p) => p.pergunta === combinada[0] && p.recomendada === combinada[1]), combinada[0])
  })
})

describe('README', () => {
  const texto = () => ler('README.md')

  test('traz o comando de instalar, a irmã, quem fez e a licença', () => {
    for (const trecho of [
      'npx skills add JeffersonMFti/saas-multitenant-do-zero', 'https://github.com/JeffersonMFti/app-do-zero-a-loja',
      'https://jeffsmf-dev.vercel.app', 'https://www.linkedin.com/in/jeffersonmonteiropy/', 'https://github.com/JeffersonMFti', 'LICENSE',
    ]) assert.ok(texto().includes(trecho), trecho)
    assert.match(ler('LICENSE'), /MIT License[\s\S]*Copyright \(c\) 2026 Jefferson Monteiro/)
    assert.doesNotMatch(texto(), /!\[/, 'sem emblema')
  })

  // Os outros passos ensinam a abrir o `cmd`, onde comando de PowerShell não existe.
  test('comando de PowerShell vem logo depois do aviso de abrir o PowerShell', () => {
    const partes = texto().replaceAll('\r\n', '\n').split('```powershell\n').slice(0, -1)
    assert.ok(partes.length)
    for (const antes of partes) assert.match(antes.trimEnd().split('\n\n').at(-1), /abra o \*\*PowerShell\*\*/)
  })

  test('a saída do conferidor mostrada é a saída de verdade', () => {
    const r = spawnSync(process.execPath, [path.join(SKILL, 'scripts', 'conferir.mjs'), path.join(RAIZ, 'testes', 'defeitos')], { encoding: 'utf8' })
    const [mostrada] = blocos(texto(), 'text').filter((b) => b.includes('ERRO'))
    assert.ok(mostrada, 'falta o bloco com a saída')
    for (const linha of mostrada.split('\n').map((l) => l.trim()).filter((l) => l && l !== '[...]')) {
      assert.ok(r.stdout.includes(linha), `o conferidor não diz: ${linha}`)
    }
  })
})

test('package.json: um comando de teste e uma única dependência, em versão exata', () => {
  const pacote = JSON.parse(ler('package.json'))
  assert.equal(pacote.scripts.test, 'node --test')
  assert.deepEqual(pacote.devDependencies, { '@electric-sql/pglite': '0.5.8' })
  assert.equal(pacote.dependencies, undefined)
})
