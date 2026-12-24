// A prova de que a empresa A não alcança a empresa B. Copie para testes/isolamento.test.mjs
// (o ".test." no nome é o que faz o `node --test` achar o arquivo).
//
// Este arquivo não precisa mudar quando você cria uma tabela: a lista vem do catálogo do banco.
// O que muda é a PARTE 1 de banco-de-teste.mjs. Se um teste daqui reprovar, conserte a migration, não o teste.

import test from 'node:test'
import assert from 'node:assert/strict'
import {
  conferirCatalogo, conferirPapeis, conferirTabela, criarBanco, semear, tabelasDoPublico, EXCECOES,
} from './banco-de-teste.mjs'

for (const expoeTudoSozinho of [false, true]) {
  const projeto = expoeTudoSozinho ? 'projeto que abre tabela nova sozinho' : 'projeto que nasce fechado'

  test(`isolamento entre empresas, em ${projeto}`, async (t) => {
    const banco = await criarBanco({ expoeTudoSozinho })
    t.after(() => banco.close())
    const cena = await semear(banco)

    await t.test('toda tabela, chave e função nasceu protegida', async () => {
      assert.deepEqual(await conferirCatalogo(banco), [])
    })

    await t.test('ninguém sobe de papel sozinho, e a empresa não fica sem dono', async () => {
      assert.deepEqual(await conferirPapeis(banco, cena), [])
    })

    for (const { nome, tipo } of await tabelasDoPublico(banco)) {
      if (tipo === 'v' || tipo === 'm' || EXCECOES.tabelasSemEmpresa[nome]) continue
      await t.test(`${nome}: a A não lê, não cria, não altera, não move e não apaga na B, e a B consegue`, async () => {
        assert.deepEqual(await conferirTabela(banco, cena, nome), [])
      })
    }
  })
}
