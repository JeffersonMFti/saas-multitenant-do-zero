// O que a pessoa digita vira centavos ou vira "não entendi". Nunca zero, nunca um valor adivinhado.
import test from 'node:test'
import assert from 'node:assert/strict'
import { formatarReais, lerReais } from '../saas-multitenant-do-zero/modelos/dinheiro.ts'

test('lê o que uma pessoa no Brasil digita', () => {
  for (const [texto, centavos] of [
    ['19,90', 1990], ['19,9', 1990], ['19', 1900], ['0', 0], ['0,05', 5], ['R$ 19,90', 1990], ['r$19,90', 1990],
    ['1.234,56', 123456], ['1.234', 123400], ['1234,56', 123456], ['1.234.567,89', 123456789], ['  50  ', 5000],
    ['R$\u00a01.234,56', 123456],
  ]) assert.equal(lerReais(texto), centavos, texto)
})

test('o que não dá para entender devolve null, e a tela pergunta de novo', () => {
  for (const texto of [
    '', '   ', 'abc', 'R$', '19.90', '1.23', '1,234.56', '1.2345', '12.34,56', '19,999', ',50', '19,', '-5', '1e3', 'NaN',
    'Infinity', '10 20', '99999999999999999999', null, undefined, 1990,
  ]) assert.equal(lerReais(texto), null, String(texto))
})

test('escreve em reais', () => {
  const simples = (centavos) => formatarReais(centavos).replace(/\u00a0/g, ' ')
  assert.equal(simples(0), 'R$ 0,00')
  assert.equal(simples(5), 'R$ 0,05')
  assert.equal(simples(123456), 'R$ 1.234,56')
  assert.equal(simples(-1990), '-R$ 19,90')
})

test('ler o que escreveu devolve o mesmo valor, sem perder centavo', () => {
  for (let centavos = 0; centavos < 200_000; centavos += 7) assert.equal(lerReais(formatarReais(centavos)), centavos)
})

test('valor quebrado não é centavo: melhor parar do que mostrar errado', () => {
  for (const valor of [19.9, NaN, Infinity, '1990', null]) assert.throws(() => formatarReais(valor), /centavos/)
})
