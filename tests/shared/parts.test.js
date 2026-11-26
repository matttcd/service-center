import { expect, it } from 'vitest'
import { groupParts, partProgress, suggestedParts, validPartQuantities } from '../../shared/parts.js'

it('preselecciona piezas físicas exactas sin convertir software ni confundir pantalla con módulo', () => {
  expect(suggestedParts('Módulo, Batería, Software, Limpieza')).toEqual(['Módulo', 'Batería'])
  expect(suggestedParts('Revisión de pantalla')).toEqual([])
  expect(suggestedParts('Cambiar módulo, Cambio de batería')).toEqual(['Módulo', 'Batería'])
  expect(suggestedParts('Limpieza de pin de carga')).toEqual([])
})
it('cuenta solo las cantidades solicitadas y entregadas, preservando llegadas históricas', () => {
  const part = { quantity: 5, orderedQty: 3, receivedQty: 2, localQty: 1, handedQty: 2 }
  expect(partProgress(part)).toEqual({ total: 5, pending: 3, handed: 2 })
  expect(validPartQuantities(part)).toBe(true)
  expect(validPartQuantities({ ...part, handedQty: 4 })).toBe(true)
  expect(validPartQuantities({ ...part, handedQty: 6 })).toBe(false)
  expect(validPartQuantities({ ...part, handedQty: -1 })).toBe(false)
  expect(validPartQuantities({ ...part, handedQty: 1.5 })).toBe(false)
  expect(partProgress({ quantity: 5, status: 'recibido', handedQty: 0 })).toEqual({ total: 5, pending: 5, handed: 0 })
})
it('preserva A10 y A10s y asignaciones de órdenes en los grupos', () => {
  const orders = ['A10', 'A10s', 'A10'].map((model, i) => ({ id: String(i), model, brand: 'Samsung', deviceType: 'Celular', status: 'falta_repuestos', spareParts: [{ id: `p${i}`, name: 'Módulo', quantity: 1, status: 'necesario' }] }))
  const groups = groupParts(orders)
  expect(groups).toHaveLength(2)
  expect(groups.find(g => g.model === 'A10').entries.map(e => e.order.id)).toEqual(['0', '2'])
  expect(groupParts([{ ...orders[0], status: 'entregado' }])).toEqual([])
})
