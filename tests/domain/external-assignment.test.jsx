import { expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import OrderSheet from '../../src/components/OrderSheet.jsx'

const header = (patch = {}) => renderToStaticMarkup(<MemoryRouter><OrderSheet order={{ id: 'external', orderNumber: 'OS0038', brand: 'Xiaomi', model: 'Redmi 14c', externalTech: 'Isaac', externalSentAt: '2026-11-27T12:00:00Z', externalReturnAt: null, ...patch }} /></MemoryRouter>).match(/<header[\s\S]*?<\/header>/)[0]

it.each(['en_tercero', 'presupuesto'])('muestra solo el externo actual cuando el equipo está afuera en %s', status => {
  const html = header({ status })
  expect(html).toContain('Isaac')
  expect(html).not.toMatch(/Envío|Regreso/)
})

it.each(['devuelto_externo', 'recibido', 'presupuesto', 'terminado'])('no presenta a Elias como externo actual después del regreso en %s', status => {
  const html = header({ status, externalTech: 'Elias', externalReturnAt: '2026-11-27T13:00:00Z' })
  expect(html).not.toContain('Elias')
  expect(html).not.toMatch(/Envío|Regreso/)
})

it('muestra la asignación actual aunque un envío antiguo no tenga fecha de salida', () => {
  expect(header({ status: 'en_tercero', externalSentAt: null })).toContain('Isaac')
})

it('distingue una nueva derivación pendiente del envío anterior ya cerrado', () => {
  const html = header({ status: 'en_tercero', externalTech: '', externalSentAt: null, externalReturnAt: '2026-11-27T13:00:00Z' })
  expect(html).toContain('Pendiente de asignar técnico externo')
  expect(html).not.toContain('Isaac')
})
