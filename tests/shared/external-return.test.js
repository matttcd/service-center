import { describe, expect, it } from 'vitest'
import { allowedTransitions, canTransitionForRole, externalReturnStatus, ORDER_STATUS_LABEL } from '../../shared/fsm.js'
import { receptionQueue, isWorkshopOrder } from '../../shared/order-workspace.js'

describe('regreso de servicio externo', () => {
  it('mantiene el presupuesto externo aprobado en recepción y fuera del taller', () => {
    const order = { status: 'presupuesto', price: 65000, notified: true, confirmed: true, budgetDestination: 'externo' }
    expect(receptionQueue(order)).toBe('externos')
    expect(isWorkshopOrder(order)).toBe(false)
    expect(isWorkshopOrder({ ...order, budgetDestination: 'taller' })).toBe(true)
    expect(isWorkshopOrder({ ...order, budgetDestination: 'retiro' })).toBe(false)
    expect(receptionQueue({ ...order, confirmed: false })).toBe('respuesta')
    expect(receptionQueue({ ...order, confirmed: false, notified: false })).toBe('avisar')
  })
  it('deja el regreso sin reparar pendiente de recepción', () => {
    const status = externalReturnStatus(false)
    expect(status).toBe('devuelto_externo')
    expect(ORDER_STATUS_LABEL[status]).toBe('Regresó de externo')
    expect(receptionQueue({ status })).toBe('externos')
  })
  it('conserva todo regreso en recepción hasta elegir el siguiente paso', () => {
    expect(receptionQueue({ status: externalReturnStatus(true) })).toBe('externos')
  })
  it('permite presupuestar el regreso y luego avisar y registrar la respuesta', () => {
    const order = { status: 'devuelto_externo', price: 79000, fix: 'Flasheo', notified: false, confirmed: false }
    expect(allowedTransitions(order)).toContain('presupuesto')
    expect(canTransitionForRole('presupuesto', 'recepcion', order)).toBe(true)
    expect(canTransitionForRole('presupuesto', 'tecnico', order)).toBe(false)
    expect(receptionQueue({ ...order, status: 'presupuesto' })).toBe('avisar')
    expect(receptionQueue({ ...order, status: 'presupuesto', notified: true })).toBe('respuesta')
  })
  it('reserva a recepción la decisión de terminar, reenviar, pasar al taller o retirar', () => {
    const order = { status: 'devuelto_externo' }
    expect(allowedTransitions(order)).toEqual(['presupuesto'])
    for (const next of allowedTransitions(order)) {
      expect(canTransitionForRole(next, 'recepcion', order)).toBe(true)
      expect(canTransitionForRole(next, 'admin', order)).toBe(true)
      expect(canTransitionForRole(next, 'tecnico', order)).toBe(false)
    }
    expect(allowedTransitions({ status: 'en_tercero', externalTech: 'Elias' })).toContain('devuelto_externo')
  })
})
