import { expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import MoneyInput from '../../src/components/MoneyInput.jsx'
import { formatMoneyInput, parseMoneyInput } from '../../src/utils/moneyInput.js'

it.each([
  ['', ''], [0, '0'], ['45000', '45.000'], ['1234567.5', '1.234.567,5'],
  ['45000.', '45.000,'], ['45000.50', '45.000,50'],
])('muestra el importe %j con separadores argentinos', (value, formatted) => {
  expect(formatMoneyInput(value)).toBe(formatted)
})

it.each([
  ['', ''], ['45.000', '45000'], ['1.234.567,50', '1234567.50'],
  ['45.000,', '45000.'], [',5', '0.5'], ['$ 45.000,50', '45000.50'],
  ['-100', null], ['1e3', null], ['abc', null], ['12,345', null], ['1,2,3', null],
])('conserva el valor numérico al editar %j', (text, canonical) => {
  expect(parseMoneyInput(text)).toBe(canonical)
})

it('mantiene el campo requerido, deshabilitado y el teclado decimal', () => {
  const html = renderToStaticMarkup(<MoneyInput value="45000.50" onChange={() => {}} required disabled aria-label="Presupuesto" />)
  expect(html).toContain('value="45.000,50"')
  expect(html).toContain('inputMode="decimal"')
  expect(html).toContain('required=""')
  expect(html).toContain('disabled=""')
})
