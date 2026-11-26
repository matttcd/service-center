import { expect, it } from 'vitest'
import { allowedTransitions } from '../../shared/fsm.js'
import { receptionQueue } from '../../shared/order-workspace.js'
import { planExternalReturn } from '../../server/external-return.js'

it('mantiene la derivación pendiente en Externos y permite asignar o cancelar sin registrar un regreso', () => {
  const order = { status: 'en_tercero', externalTech: '', externalSentAt: null }
  expect(receptionQueue(order)).toBe('externos')
  expect(allowedTransitions(order)).toContain('en_tercero')
  expect(allowedTransitions(order)).not.toContain('devuelto_externo')
  expect(() => planExternalReturn(order, { repaired: true }, 'admin')).toThrow(/asign|env/i)
})
it('el presupuesto cambiado va a Avisar salvo clientes sin comunicación', () => {
  const order = { status: 'presupuesto', price: 65000, notified: false, confirmed: false }
  expect(receptionQueue(order)).toBe('avisar')
  expect(receptionQueue({ ...order, noContact: true })).toBe('respuesta')
})
it('el servicio simple puede finalizarse después de aprobar el nuevo presupuesto', () => {
  const order = { status: 'presupuesto', price: 65000, isSimpleService: true, notified: true, confirmed: true }
  expect(receptionQueue(order)).toBe('simples')
  expect(allowedTransitions(order)).toContain('terminado')
})
