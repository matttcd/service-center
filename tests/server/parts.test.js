import { expect, it } from 'vitest'
import { movePart } from '../../server/parts.js'

const part = { quantity: 3, orderedQty: 0, receivedQty: 0, localQty: 0, handedQty: 0 }
it('entrega directamente al técnico, admite parciales y conserva los contadores históricos', () => {
  let next = { ...part, ...movePart(part, 'entrega', 1) }
  expect(next).toMatchObject({ handedQty: 1, status: 'necesario', orderedQty: 0, receivedQty: 0, localQty: 0 })
  next = { ...next, ...movePart(next, 'entrega', 2) }
  expect(next).toMatchObject({ handedQty: 3, status: 'entregado', orderedQty: 0, receivedQty: 0, localQty: 0 })
  expect(movePart(next, 'entrega', -1)).toEqual({ handedQty: 2, status: 'necesario' })
})
it('no exige marcar llegadas antiguas y no las transforma en entregas', () => {
  expect(movePart({ ...part, orderedQty: 3, receivedQty: 3 }, 'entrega', 3)).toEqual({ handedQty: 3, status: 'entregado' })
})
it('rechaza sobreentregas, cantidades inválidas y los pasos retirados del proveedor', () => {
  for (const quantity of [0, 4, -1, 1.5, NaN]) expect(() => movePart(part, 'entrega', quantity)).toThrow()
  for (const kind of ['pedido', 'llegada', 'disponible', 'toString', 'constructor']) expect(() => movePart(part, kind, 1)).toThrow()
})
it('permite corregir entregas históricas superiores al límite del formulario nuevo', () => {
  expect(movePart({ ...part, quantity: 1500, handedQty: 1500 }, 'entrega', -1500)).toEqual({ handedQty: 0, status: 'necesario' })
})
