import { expect, it } from 'vitest'
import { buildOrderHtml } from '../../server/pdf/orderTemplate.js'
import { buildPickupHtml } from '../../server/pdf/pickupTemplate.js'
import { buildLabelHtml, labelWork } from '../../server/pdf/labelTemplate.js'
import { pdfSignature } from '../../src/utils/pdfPreview.js'

const order = { id: 'legacy', orderNumber: 'OS9001', isLegacy: true, brand: 'Samsung', model: 'A15', diagnosisType: 'visible', price: 0, advance: 0, createdAt: '2026-11-20T12:00:00Z', receivedByName: 'Ana' }

it.each([buildOrderHtml, buildPickupHtml])('identifica el equipo anterior sin inventar presupuesto, seña ni trabajo', (render) => {
  const html = render(order, { fullName: 'Cliente' })
  expect(html).toContain('Equipo anterior')
  expect(html).toContain('Saldo pendiente')
  expect(html.replace(/\s/g, ' ')).toContain('$ 0')
  expect(html).toContain('Trabajo anterior no informado')
  expect(html).toContain('Sin fecha registrada')
  expect(html).toContain('Cargado en sistema')
  expect(html).toContain('Cargó')
  expect(html).not.toContain('class="lbl">Presupuesto')
  expect(html).not.toMatch(/class="lbl">Se[nñ]a/)
})

it.each([buildOrderHtml, buildPickupHtml])('conserva y escapa la referencia anterior y su fecha civil', (render) => {
  const html = render({ ...order, previousOrderNumber: '<REF-45>', previousReceivedOn: '2025-01-01', fix: 'Batería' }, {})
  expect(html).toContain('&lt;REF-45&gt;')
  expect(html).toContain('01/01/2025')
  expect(html).toContain('Batería')
  expect(html).toContain('OS9001')
})

it('identifica etiquetas PDF y RAW y mantiene el código de la nueva orden', () => {
  expect(labelWork(order)).toContain('Equipo anterior')
  expect(labelWork(order)).toContain('Trabajo anterior no informado')
  const html = buildLabelHtml({ ...order, previousOrderNumber: '<REF-45>', previousReceivedOn: '2025-01-01' }, {}, { labelWidthMm: 55, labelHeightMm: 44 })
  expect(html).toContain('Equipo anterior')
  expect(html).toContain('&lt;REF-45&gt;')
  expect(html).toContain('01/01/2025')
  expect(html).toContain('<svg')
  expect(html).toContain('OS9001')
})

it.each([{ isLegacy: false }, { previousReceivedOn: '2025-01-01' }, { previousOrderNumber: 'REF-45' }])('invalida la vista previa al cambiar los datos anteriores %j', (patch) => {
  expect(pdfSignature({ ...order, ...patch }, {})).not.toBe(pdfSignature(order, {}))
})
