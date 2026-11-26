import { describe, expect, it } from 'vitest'
import { receptionTasks } from '../../shared/reception-tasks.js'

const order = { id: 'order', status: 'presupuesto', price: 0, fix: 'Batería', budgetDestination: 'taller', spareParts: [] }
const kinds = value => receptionTasks(value).map(task => task.kind)
describe('Tareas operativas de recepción', () => {
  it('separa presupuesto faltante, aviso y resolución real', () => {
    expect(kinds(order)).toEqual(['quote_missing'])
    expect(kinds({ ...order, price: 10 })).toEqual(['quote_notice'])
    expect(kinds({ ...order, price: 10, notified: true })).toEqual([])
    expect(kinds({ ...order, price: 10, noContact: true })).toEqual([])
    expect(kinds({ ...order, status: 'terminado' })).toEqual(['finished_notice'])
  })
  it('no incluye bajas, entregas ni saldos históricos', () => {
    expect(kinds({ ...order, deletedAt: new Date() })).toEqual([])
    expect(kinds({ ...order, status: 'entregado' })).toEqual([])
    expect(kinds({ ...order, status: 'terminado', isLegacy: true })).toEqual([])
  })
  it('avisa cantidades pendientes de entregar sin exigir compras ni llegadas al local', () => {
    const part = { id: 'part', quantity: 5, orderedQty: 2, receivedQty: 1, localQty: 1, handedQty: 1 }
    expect(kinds({ ...order, status: 'falta_repuestos', spareParts: [part] })).toEqual(['parts_handoff'])
    expect(kinds({ ...order, status: 'falta_repuestos', spareParts: [{ ...part, handedQty: 5 }] })).toEqual([])
    expect(kinds({ ...order, status: 'falta_repuestos' })).toEqual(['parts_missing'])
    expect(kinds({ ...order, status: 'terminado', notified: true, spareParts: [part] })).toEqual([])
  })
  it('distingue envío externo pendiente y regreso sin resolver', () => {
    expect(kinds({ ...order, status: 'en_tercero' })).toEqual(['external_dispatch'])
    expect(kinds({ ...order, status: 'en_tercero', externalTech: 'Técnico' })).toEqual(['external_return'])
    expect(kinds({ ...order, status: 'devuelto_externo' })).toEqual(['external_return'])
  })
  it('cambia revisión por presupuesto y cantidades, nunca por cliente o leído', () => {
    expect(receptionTasks({ ...order, customer: { fullName: 'Otro' }, read: true })).toEqual(receptionTasks(order))
    expect(receptionTasks({ ...order, price: 10 })[0].revision).not.toEqual(receptionTasks({ ...order, price: 20 })[0].revision)
  })
})
