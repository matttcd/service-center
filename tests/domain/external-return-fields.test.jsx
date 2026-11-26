import { expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import ExternalReturnFields from '../../src/components/ExternalReturnFields.jsx'

const render = (patch = {}) => renderToStaticMarkup(<ExternalReturnFields draft={{ returnChoice: '', returnResult: null, returnFix: 'Placa', returnPrice: '45000', returnDestination: 'externo', returnCharge: '', ...patch }} onChange={() => {}} fixes={['Placa']} />)

it('elige el siguiente paso antes de preguntar si se reparó', () => {
  const html = render()
  for (const text of ['Siguiente paso', 'Enviar a otro técnico externo', 'Volver al taller', 'Preparar retiro']) expect(html).toContain(text)
  expect(html).not.toContain('name="external-result"')
})
it.each(['external', 'workshop'])('%s no obliga a cargar un presupuesto ni un resultado de reparación', returnChoice => {
  const html = render({ returnChoice })
  expect(html).not.toContain('name="external-result"')
  expect(html).not.toContain('inputmode="decimal"')
})
it('al preparar retiro pregunta el resultado y luego exige el cargo si no se reparó', () => {
  expect(render({ returnChoice: 'pickup' })).toContain('name="external-result"')
  const html = render({ returnChoice: 'pickup', returnResult: false })
  expect(html).toContain('Importe de revisión / retiro')
  expect(html).toContain('Ingresá cero si no corresponde cobrar')
})
