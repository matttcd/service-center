import { expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import WorkPicker from '../../src/components/WorkPicker.jsx'

it('presenta piezas con el estilo de selección y abre Otro como diálogo', () => {
  const html = renderToStaticMarkup(<WorkPicker options={['Cambio de módulo', 'Módulo', 'Cambio de batería']} selected={['Cambio de módulo']} onChange={() => {}} />)
  expect(html).not.toContain('Cambio de')
  expect(html.match(/>Módulo<\/button>/g)).toHaveLength(1)
  expect(html).toContain('aria-pressed="true"')
  expect(html).toContain('rounded-full')
  expect(html).toContain('aria-haspopup="dialog"')
  expect(html).not.toContain('<textarea')
})

it('presenta una sola opción y conserva su nombre cuando la selección varía en acentos o mayúsculas', () => {
  const html = renderToStaticMarkup(<WorkPicker options={['Módulo', 'MODULO', 'Batería', 'BATERIA']} selected={['modulo', 'Cambio de MÓDULO', 'bateria']} onChange={() => {}} />)
  expect(html.match(/aria-pressed="true"/g)).toHaveLength(2)
  expect(html.match(/>Módulo<\/button>/g)).toHaveLength(1)
  expect(html.match(/>Batería<\/button>/g)).toHaveLength(1)
  expect(html).not.toContain('>MODULO<')
})
